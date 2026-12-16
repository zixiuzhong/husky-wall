const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Use calendar-day numbers so a daylight-saving transition cannot move a reward.
export function campusDay(now = new Date()) {
  const parts = Object.fromEntries(eastern.formatToParts(now).map(part => [part.type, part.value]));
  return Math.floor(Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86400000);
}

export function freshWallet(day) {
  return { day, permanent: 0, pending: 0, lastCheck: null, streak: 0,
    penaltyFor: null, bonus: 0, spent: 0, teamCharges: {}, coupons: [], partner: null, collaborations: {} };
}

export function toDay(wallet, day) {
  // Older active teams spent from the same balance as the personal wallet.
  // Carry forward that visible balance on their last recorded day.
  wallet.teamCharges ??= wallet.team && wallet.spent > 0 ? {[wallet.team.id]:wallet.spent} : {};
  if (wallet.day >= day) {
    // Freeze the team's base on first participation. Later cap edits, leaving,
    // and rejoining must not replenish today's shared allowance.
    if (wallet.team || Object.keys(wallet.teamCharges).length) wallet.teamBaseToday ??= wallet.personalCap ?? 50+wallet.permanent;
    return wallet;
  }
  wallet.permanent += wallet.pending;
  wallet.pending = 0;
  wallet.day = day;
  wallet.bonus = 0;
  wallet.spent = 0;
  delete wallet.addedInk;
  delete wallet.addedSpent;
  wallet.teamCharges = {};
  delete wallet.teamBaseToday;
  if (wallet.ownerInk) {
    wallet.ownerInk.spent = 0;
    delete wallet.ownerInk.addedInk;
    delete wallet.ownerInk.addedSpent;
  }
  if (wallet.lastCheck !== null && day - wallet.lastCheck >= 4 && wallet.penaltyFor !== wallet.lastCheck) {
    wallet.permanent = Math.max(0, wallet.permanent - 10);
    wallet.penaltyFor = wallet.lastCheck;
  }
  if (wallet.lastCheck === null || day - wallet.lastCheck > 1) wallet.streak = 0;
  if(wallet.team)wallet.teamBaseToday=wallet.personalCap ?? 50+wallet.permanent;
  return wallet;
}

const weekLength = 7;
const weeklyBaseInk = 10;
function cycleDay(streak) { return ((streak - 1) % weekLength) + 1; }

export function rewardAt(streak) {
  const milestone = cycleDay(streak);
  return milestone === 7 ? 30 : milestone === 3 ? 20 : 10;
}

export function checkIn(wallet) {
  if (wallet.lastCheck === wallet.day) return;
  wallet.streak += 1;
  wallet.lastCheck = wallet.day;
  wallet.bonus += rewardAt(wallet.streak);
  if (cycleDay(wallet.streak) === weekLength) wallet.pending += weeklyBaseInk;
}

function calendarDate(day) {
  // campusDay encodes the Boston calendar date as an ordinal, independent of
  // the actual length of that day when the clocks change.
  return new Date(day * 86400000).toISOString().slice(0, 10);
}

export function checkInPreview(wallet) {
  const projected = structuredClone(wallet);
  const [today, ...upcoming] = Array.from({length: 4}, (_, offset) => {
    const day = wallet.day + offset;
    toDay(projected, day);
    const checkedIn = projected.lastCheck === day;
    checkIn(projected);
    const baseIncrease = projected.pending;
    return {date: calendarDate(day), streakDay: projected.streak,
      cycleNumber: Math.ceil(projected.streak / weekLength), cycleDay: cycleDay(projected.streak), checkedIn,
      rewardInk: rewardAt(projected.streak), baseInk: projected.personalCap ?? 50 + projected.permanent,
      baseIncrease, baseEffectiveDate: baseIncrease ? calendarDate(day + 1) : null};
  });
  // An unbroken streak proves which earlier dates in the current cycle were
  // checked in. A lapse starts a fresh cycle and cannot mark old days complete.
  const start = wallet.day - today.cycleDay + 1;
  const days = Array.from({length:weekLength}, (_, index) => {
    const dateOrdinal = start + index;
    const streakDay = today.streakDay - today.cycleDay + index + 1;
    const baseIncrease = index + 1 === weekLength ? weeklyBaseInk : 0;
    return {date:calendarDate(dateOrdinal), cycleDay:index + 1, streakDay,
      checkedIn:dateOrdinal < wallet.day || (dateOrdinal === wallet.day && today.checkedIn),
      rewardInk:rewardAt(streakDay), baseIncrease,
      baseEffectiveDate:baseIncrease ? calendarDate(dateOrdinal + 1) : null};
  });
  return {today, upcoming, cycle:{number:today.cycleNumber, day:today.cycleDay, days}};
}

const safeTotal=(a,b)=>Math.min(Number.MAX_SAFE_INTEGER,a+b);
const teamLimit=wallet=>safeTotal(wallet.teamBaseToday ?? wallet.personalCap ?? 50+wallet.permanent,wallet.bonus);
export const personalBase=wallet=>safeTotal(wallet.personalCap ?? 50+wallet.permanent,wallet.bonus);
export function ledgerCapacity(ledger,base) { return safeTotal(base,ledger.addedInk || 0); }
export function ledgerRemaining(ledger,base) {
  return safeTotal(Math.max(0,base-ledger.spent), Math.max(0,(ledger.addedInk || 0)-(ledger.addedSpent || 0)));
}
// Keep today's additions separately spendable even after a cap is lowered
// below prior debits. Raising the cap later still respects those debits.
export function debitLedger(ledger,base,amount) {
  const fromBase=Math.min(amount,Math.max(0,base-ledger.spent));
  ledger.spent+=fromBase;
  if (amount>fromBase) ledger.addedSpent=(ledger.addedSpent || 0)+(amount-fromBase);
}
export function capacity(wallet) { return ledgerCapacity(wallet,personalBase(wallet)); }
export function remaining(wallet) { return ledgerRemaining(wallet,personalBase(wallet)); }

// Only a team that actually spent the member's Ink gets a ledger entry.
// Leaving takes the unspent Ink elsewhere; rejoining restores this team's
// previous spending to the capacity shown in its tank and member list.
export function spentInCurrentTank(wallet) {
  return wallet.team ? wallet.teamCharges[wallet.team.id] ?? 0 : safeTotal(wallet.spent,wallet.addedSpent || 0);
}
export function teamContribution(wallet) {
  return Math.min(teamLimit(wallet), teamRemaining(wallet) + spentInCurrentTank(wallet));
}
export function teamSpentToday(wallet) {
  return Object.values(wallet.teamCharges).reduce((total,amount)=>total+amount,0);
}
export function teamRemaining(wallet) {
  return Math.max(0, teamLimit(wallet) - teamSpentToday(wallet));
}

// The caller supplies teammates in the order they joined, with the leader first.
function peersList(peers) { return Array.isArray(peers) ? peers : peers ? [peers] : []; }

export function spend(wallet, peers, cost, charges=[]) {
  const sources = [wallet, ...peersList(peers)];
  const available = wallet.team ? teamRemaining : remaining;
  if (sources.reduce((sum, source) => sum + available(source), 0) < cost) return false;
  let unpaid = cost;
  for (const source of sources) {
    const charge = Math.min(unpaid, available(source));
    if (charge && source.team) source.teamCharges[source.team.id] = spentInCurrentTank(source) + charge;
    else if (!source.team) debitLedger(source,personalBase(source),charge);
    charges.push(charge);
    unpaid -= charge;
    if (!unpaid) break;
  }
  return true;
}

export function ownerSettings(wallet) {
  return wallet.ownerInk?.policy === 2 ? wallet.ownerInk : {mode: 'unlimited', cap: null, spent: 0, revision: 0};
}

// A private owner allowance never enters the group's shared balance.
export function inkBalance(wallet, peers, privateOwner) {
  if (privateOwner) {
    const settings = ownerSettings(wallet);
    if (settings.mode === 'unlimited') {
      return {unlimited: true, remaining: null, capacity: null, personalRemaining: null, personalCapacity: null};
    }
    if (settings.mode === 'limited') {
      const left=ledgerRemaining(settings,settings.cap),cap=ledgerCapacity(settings,settings.cap);
      return {unlimited: false, remaining: left, capacity: cap, personalRemaining: left, personalCapacity: cap};
    }
  }
  const sources = [wallet, ...peersList(peers)];
  const contribution = wallet.team ? teamContribution : capacity;
  const available = wallet.team ? teamRemaining : remaining;
  return {unlimited: false, personalCapacity: capacity(wallet), personalRemaining: remaining(wallet),
    capacity: sources.reduce((sum, source) => safeTotal(sum,contribution(source)), 0),
    remaining: sources.reduce((sum, source) => safeTotal(sum,available(source)), 0)};
}

export function chargePost(wallet, peers, cost, privateOwner, charges=[]) {
  if (privateOwner) {
    const settings = ownerSettings(wallet);
    if (settings.mode === 'unlimited') return true;
    if (settings.mode === 'limited') {
      if (cost > ledgerRemaining(settings,settings.cap)) return false;
      debitLedger(settings,settings.cap,cost);
      charges.push(cost);
      return true;
    }
  }
  return spend(wallet, peers, cost, charges);
}
