import { createTeamInkVessel, inkState } from './ink-vessel.js';

export const dockLayouts = ['flank', 'tuck', 'peek'];
const sampleMembers = [
  {id:'demo-you', name:'You', contributed:50},
  {id:'demo-mina', name:'Mina', contributed:60},
  {id:'demo-jules', name:'Jules', contributed:50},
  {id:'demo-remy', name:'Remy', contributed:70},
  {id:'demo-kai', name:'Kai', contributed:50}
];
const sampleRemaining = [42,76,94,153,160];

export function sampleDockMember(size) {
  if (!Number.isInteger(size) || size < 1 || size > sampleMembers.length) return null;
  const members = sampleMembers.slice(0,size);
  const ink = {remaining:sampleRemaining[size-1],capacity:members.reduce((sum,person) => sum+person.contributed,0)};
  return {...members[0],ink,team:size > 1 ? {name:'Sample team',leaderId:members[0].id,members,...ink} : null};
}

function rosterBalance(members) {
  return members.reduce((sum,person) => ({
    remaining:sum.remaining+person.remaining,capacity:sum.capacity+person.capacity
  }),{remaining:0,capacity:0});
}

function privateAllowance(member) {
  return member?.ink?.unlimited || member?.ownerInk?.mode === 'limited' || member?.ownerInk?.mode === 'unlimited';
}

export function teamInkState(member, draft = 0) {
  const team = member?.team;
  if (!team) return inkState(member?.ink,draft);
  const balance = Number.isFinite(team.remaining) && Number.isFinite(team.capacity) ? team : rosterBalance(team.members);
  return inkState(balance,privateAllowance(member) ? 0 : draft);
}

export function teamTankMembers(members, selfId) {
  const index = members.findIndex(person => person.id === selfId);
  if (index <= 0) return members;
  return [members[index],...members.slice(0,index),...members.slice(index+1)];
}

export function dockReading(member, draft, {studio = true, sample = false} = {}) {
  const team = studio && member?.team;
  const shared = team && !privateAllowance(member);
  const state = shared ? teamInkState(member,draft) : inkState(member?.ink,draft);
  const caption = shared ? (sample ? 'Sample team Ink' : 'Team Ink') : team ? 'Your Ink' : sample ? 'Sample' : '';
  return {state,caption};
}

export function createTeamBottles(group, onChoose) {
  const bottles = new Map();
  const doc = group.ownerDocument;
  return function render(member, draft = 0, {sample = false} = {}) {
    const roster = teamTankMembers(member?.team?.members || [],member?.id);
    const ids = new Set(roster.map(person => person.id));
    for (const [id,entry] of bottles) {
      if (!ids.has(id)) {
        entry.paint.dispose?.();
        entry.button.remove();
        bottles.delete(id);
      }
    }
    group.hidden = roster.length === 0;
    if (group.dataset.count !== String(roster.length)) {
      group.dataset.count = String(roster.length);
      group.style.setProperty('--tank-count',String(roster.length || 1));
    }
    const state = teamInkState(member,draft);
    roster.forEach((person,index) => {
      let entry = bottles.get(person.id);
      if (!entry) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'team-bottle';
        const glass = doc.createElement('span');
        glass.className = 'team-vessel';
        glass.setAttribute('aria-hidden','true');
        button.setAttribute('aria-haspopup','dialog');
        button.append(glass);
        button.addEventListener('click',() => onChoose(person.id));
        entry = {button,glass};
        bottles.set(person.id,entry);
      }
      const isSelf = person.id === member.id;
      if (entry.slot !== index || entry.button.dataset.self !== String(isSelf)) {
        entry.paint?.dispose?.();
        entry.slot = index;
        entry.button.dataset.slot = String(index);
        entry.button.dataset.self = String(isSelf);
        entry.paint = createTeamInkVessel(entry.glass,index);
        entry.caption?.remove();
        entry.caption=null;
        if (isSelf) {
          entry.caption=doc.createElement('span');
          entry.caption.className='collection-caption';
          entry.caption.setAttribute('aria-hidden','true');
          entry.caption.textContent='Preview tanks';
          entry.button.append(entry.caption);
        }
      }
      if (group.children[index] !== entry.button) group.insertBefore(entry.button,group.children[index] || null);
      if (isSelf) entry.paint.setSkin?.(member.bottles?.equipped);
      if (isSelf) entry.caption.hidden=!sample;
      const destination = sample ? 'Open team tank preview' : isSelf ? 'Open Bottle collection' : 'Open Team';
      const label = isSelf ? 'Shared Ink, '+state.left.toLocaleString()+' of '+state.capacity.toLocaleString()+'. '+destination : destination;
      if (entry.label !== label) {
        entry.label = label;
        entry.button.title = isSelf && !sample ? '' : destination;
        entry.button.setAttribute('aria-label',label);
      }
      entry.paint(state);
    });
  };
}
