import { BOTTLE_REQUIREMENTS } from '../../public/bottle-collection.js';
import { expect } from './http.js';
import { member, mutate, saveWallet, WalletChanged } from './wallet-store.js';

const uploadUsageVersion = 2;
const oldKind = "json_extract(nullif(body,''),'$.kind')";
const oldMediaType = "json_extract(nullif(body,''),'$.content.mediaType')";
const receiptTool = `coalesce(ink_tool, CASE WHEN ${oldKind}='pdf' AND ${oldMediaType} GLOB 'image/*'
  THEN 'image' ELSE ${oldKind} END)`;
// The parameter is 1 for the administrator, whose old quotes could be free.
// A stored zero is a real receipt. NULL means no actual payment was recorded.
const receiptInk = `coalesce(charged_ink, CASE WHEN ?=0 THEN json_extract(nullif(body,''),'$.cost') END)`;

export function emptyBottleShelf(signupDay) {
  const shelf = {equipped:'flask',usage:{draw:0,text:0,pdf:0},uploadUsageVersion};
  if (signupDay!==undefined) shelf.visit={day:signupDay,loginDays:1,bestLoginStreak:1};
  return shelf;
}

export async function initializeBottleShelf(db, owner, isAdmin) {
  const previous = owner.wallet.bottles;
  if (previous?.uploadUsageVersion === uploadUsageVersion) return false;
  const shelf = previous || emptyBottleShelf();
  // Earlier shelves already include paid PDFs, even ones since removed.
  // Only images were omitted. An account without a shelf needs every tool.
  const {results} = await db.prepare(`WITH receipts AS (
      SELECT ${receiptTool} AS tool,${receiptInk} AS ink FROM posts WHERE member_id=?
    ), totals AS (
      SELECT tool,sum(ink) AS spent FROM receipts WHERE ink>0 AND (?=0 OR tool='image') GROUP BY tool
    )
    SELECT m.revision,totals.tool,totals.spent FROM members m LEFT JOIN totals ON 1 WHERE m.id=?`)
    .bind(Number(isAdmin),owner.id,Number(!!previous),owner.id).all();
  if (results[0]?.revision!==owner.revision) throw new WalletChanged();
  for (const {tool,spent} of results) {
    const kind = tool === 'image' ? 'pdf' : tool;
    if (Object.hasOwn(shelf.usage,kind) && Number.isSafeInteger(spent) && spent>0) shelf.usage[kind]+=spent;
  }
  shelf.uploadUsageVersion = uploadUsageVersion;
  owner.wallet.bottles = shelf;
  return true;
}

// Old visible posts still have their author, media type and quote. Keep what can
// be proved in private columns before clearing their public content.
export function removePostContent(db, id, isAdmin) {
  return db.prepare(`UPDATE posts SET ink_tool=${receiptTool},charged_ink=${receiptInk},
    body='',file_id=NULL,sequence=(SELECT MAX(sequence)+1 FROM posts) WHERE id=? AND body<>''`)
    .bind(Number(isAdmin),id);
}

export async function prepareBottleShelf(db, owner, day, isAdmin, persistUpgrade=false) {
  const initialized = await initializeBottleShelf(db,owner,isAdmin);
  const shelf = owner.wallet.bottles;
  const needsVisit = shelf.visit?.day !== day;
  if (needsVisit) {
    // Consecutive Boston dates share a run ID. Passive teammate charges have active=0.
    const streak = await db.prepare(`WITH visits AS (
        SELECT day, day-row_number() OVER(ORDER BY day) AS run FROM member_daily
        WHERE member_id=? AND active=1 AND day<=?
      ), runs AS (SELECT max(day) AS last,count(*) AS days FROM visits GROUP BY run)
      SELECT coalesce(max(CASE WHEN last=? THEN days END),0) AS loginDays,
        coalesce(max(days),0) AS bestLoginStreak FROM runs`).bind(owner.id,day,day).first();
    shelf.visit={day,...streak};
  }
  if (initialized && persistUpgrade) {
    // A legacy profile pays the history scan once. Update only the shelf so
    // reading a profile cannot advance the persisted Boston day or its Ink.
    await db.prepare(`UPDATE members SET wallet=CASE WHEN revision=? THEN
      json_set(wallet,'$.bottles',json(?)) ELSE NULL END,revision=revision+1 WHERE id=?`)
      .bind(owner.revision,JSON.stringify(shelf),owner.id).run();
    owner.revision++;
  }
  return initialized || needsVisit;
}

export function bottleProgress(shelf) {
  const {equipped,usage,visit:{loginDays,bestLoginStreak}} = shelf;
  const unlocked = Object.entries(BOTTLE_REQUIREMENTS)
    .filter(([,rule])=>(rule.tool ? usage[rule.tool] : bestLoginStreak)>=rule.target)
    .map(([id])=>id);
  return {equipped,usage,loginDays,bestLoginStreak,unlocked};
}

export async function equipBottle(db, id, body, day, isAdmin) {
  expect(body.expectedMemberId === id,409,'Your account changed. Open your bottles again.');
  expect(typeof body.bottleId === 'string' && Object.hasOwn(BOTTLE_REQUIREMENTS,body.bottleId),400,'Choose a bottle from your collection.');
  await mutate(async () => {
    const owner = await member(db,id,day);
    const initialized = await prepareBottleShelf(db,owner,day,isAdmin);
    const progress = bottleProgress(owner.wallet.bottles);
    expect(progress.unlocked.includes(body.bottleId),403,'This bottle is still locked.');
    if (!initialized && progress.equipped===body.bottleId) return;
    owner.wallet.bottles.equipped=body.bottleId;
    await saveWallet(db,owner).run();
  });
}
