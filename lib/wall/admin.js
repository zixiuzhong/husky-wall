import {attributedPosts,attributedMark} from './post-read.js';
import {expect,json,string} from './http.js';
import {debitLedger,ledgerCapacity,ledgerRemaining,ownerSettings,personalBase,teamSpentToday} from './ink.js';
import {account,mutate,saveWallet} from './wallet-store.js';

function accountLedger(row,adminId) {
  const settings=row.id===adminId ? ownerSettings(row.wallet) : null;
  if(settings?.mode==='limited') return {mode:'limited',source:settings,base:settings.cap};
  return {mode:settings?.mode || 'standard',source:row.wallet,base:personalBase(row.wallet)};
}

export function personalBalance(row,adminId) {
  const wallet=row.wallet;
  const {mode,source,base}=accountLedger(row,adminId);
  const unlimited=mode==='unlimited';
  return {id:row.id,name:row.name,day:wallet.day,revision:row.revision,mode,unlimited,
    recurringCap:mode==='limited' ? source.cap : wallet.personalCap ?? null,
    capacity:unlimited ? null : ledgerCapacity(source,base),
    remaining:unlimited ? null : ledgerRemaining(source,base),
    // The activity ledger records the actual payer, including a partner's
    // use of a two-person tank. Independent Team payments have a separate ledger.
    used:Math.max(0,row.dailyInk-teamSpentToday(wallet)),
    sharing:wallet.partner ? 'pair' : wallet.team ? 'team' : 'solo'};
}

const dailyLedger=`SELECT m.id,m.name,m.wallet,m.revision,coalesce(d.ink,0) AS dailyInk
  FROM members m LEFT JOIN member_daily d ON d.member_id=m.id AND d.day=?`;

async function readMember(db,id,day) {
  const row=await db.prepare(dailyLedger+' WHERE m.id=?').bind(day,id).first();
  expect(row,404,'Member not found.');
  return account(row,day);
}

export async function directoryInk(db,adminId,day,members) {
  if(!members.length)return [];
  const ids=members.map(m=>m.id);
  const {results}=await db.prepare(dailyLedger+' WHERE m.id IN (SELECT value FROM json_each(?))')
    .bind(day,JSON.stringify(ids)).all();
  const balances=new Map(results.map(row=>[row.id,personalBalance(account(row,day),adminId)]));
  return members.map(m=>({...m,personalInk:balances.get(m.id)}));
}

export async function memberInk(db,adminId,memberId,day) {
  const row=await readMember(db,string(memberId,64,'Choose a member.'),day);
  return json({member:personalBalance(row,adminId)});
}

function applyInkChange(row,adminId,action,value) {
  const {source,base,mode}=accountLedger(row,adminId);
  if(action==='set-cap') {
    if (row.id===adminId) {
      const settings=ownerSettings(row.wallet);
      const next=value===null ? 'standard' : 'limited';
      const carriedAddition=mode==='unlimited' ? 0 : (source.addedInk || 0);
      if(next==='limited')expect(Number.isSafeInteger(value+carriedAddition),400,'The resulting limit is too large.');
      row.wallet.ownerInk={policy:2,mode:next,cap:value,revision:settings.revision+1,
        spent:mode==='unlimited' ? 0 : source.spent,
        ...(carriedAddition ? {addedInk:carriedAddition,addedSpent:source.addedSpent || 0} : {})};
    } else {
      const dailyBase=value ?? 50+row.wallet.permanent;
      expect(Number.isSafeInteger(dailyBase+row.wallet.bonus+(source.addedInk || 0)),400,'The resulting limit is too large.');
      if(value===null)delete row.wallet.personalCap;
      else row.wallet.personalCap=value;
    }
    return;
  }
  expect(mode!=='unlimited',409,'This account already has unlimited Ink.');
  if(action==='refill') {
    source.spent=0;
    delete source.addedSpent;
  } else if(action==='add') {
    expect(Number.isSafeInteger(ledgerCapacity(source,base)+value),400,'The resulting balance is too large.');
    source.addedInk=(source.addedInk || 0)+value;
  } else {
    expect(value<=ledgerRemaining(source,base),409,'The amount exceeds this member’s personal Ink balance.');
    debitLedger(source,base,value);
  }
}

export async function changeMemberInk(db,adminId,input,day) {
  expect(input.expectedMemberId===adminId,409,'Your wall account changed. Reopen this action.');
  const target=string(input.memberId,64,'Choose a member.');
  const {revision,requestId,action}=input;
  expect(input.day===day && Number.isSafeInteger(revision) && revision>=0,409,'Refresh this member’s daily balance.');
  expect(typeof requestId==='string' && /^[a-z0-9-]{8,80}$/i.test(requestId),400,'This change needs a request ID.');
  expect(['set-cap','refill','add','deduct'].includes(action),400,'Choose a valid Ink action.');
  const value=action==='set-cap' ? input.cap : action==='refill' ? null : input.amount;
  if(action==='set-cap')expect(value===null || (Number.isSafeInteger(value) && value>=0),400,'Choose a nonnegative whole cap or the normal allowance.');
  if(action==='add' || action==='deduct')expect(Number.isSafeInteger(value) && value>0,400,'Use a positive whole amount of Ink.');
  const result=await mutate(async()=>{
    const row=await readMember(db,target,day);
    const previous=await db.prepare('SELECT * FROM admin_ink_changes WHERE request_id=?').bind(requestId).first();
    if(previous) {
      expect(previous.actor_id===adminId && previous.member_id===target && previous.day===day &&
        previous.revision===revision && previous.action===action && previous.amount===value,409,'This request ID was already used.');
      // The first wallet read may have preceded a competing request's commit.
      return personalBalance(await readMember(db,target,day),adminId);
    }
    const beforeUpgrade=action==='refill' ? row.wallet.lastInkReset : action==='deduct' ? row.wallet.lastDeduction : null;
    if(beforeUpgrade?.requestId===requestId) {
      expect(beforeUpgrade.revision===revision && (action==='refill' ? beforeUpgrade.day===day : beforeUpgrade.amount===value),409,'This request ID was already used.');
      return personalBalance(row,adminId);
    }
    expect(row.revision===revision,409,'The balance changed. Review the latest amount and confirm again.');
    applyInkChange(row,adminId,action,value);
    await db.batch([saveWallet(db,row),db.prepare(`INSERT INTO admin_ink_changes
      (request_id,actor_id,member_id,day,revision,action,amount) VALUES(?,?,?,?,?,?,?)`)
      .bind(requestId,adminId,target,day,revision,action,value)]);
    return personalBalance({...row,revision:revision+1},adminId);
  });
  return json({member:result});
}

export async function adminPost(db,id) {
  const row=await db.prepare(attributedPosts+" WHERE p.id=? AND p.body<>''")
    .bind(string(id,64,'Choose a post.')).first();
  expect(row,404,'This post is no longer on the wall.');
  return json({post:attributedMark(row)});
}
