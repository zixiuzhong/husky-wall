const modes = {email:'Email', link:'Link', id:'ID', name:'Name'};
const searchMode = mode => mode === 'name' || mode === 'id';
const publicId = id => id.slice(0,8).toUpperCase();
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const hasSpace = team => team.members.length + team.outgoing.length < 5;

function recentKey(owner, mode) {
  return 'huskywall.team-search.' + owner + '.' + mode;
}
function validTerm(mode, term) {
  return mode === 'id' ? /^[a-z0-9_-]{1,64}$/i.test(term) :
    mode === 'name' && term.length > 0 && term.length <= 48;
}
function rememberable(mode, term) {
  return typeof term === 'string' && validTerm(mode,term) && !/[@\u0000-\u001f]|:\/\//.test(term);
}
function recent(owner, mode) {
  try {
    const list = JSON.parse(localStorage.getItem(recentKey(owner,mode)));
    return Array.isArray(list) ? list.filter(term => rememberable(mode,term)).slice(0,5) : [];
  } catch { return []; }
}
function remember(owner, mode, term) {
  if (!rememberable(mode,term)) return;
  const saved = recent(owner,mode).filter(value => value.toLowerCase() !== term.toLowerCase());
  try { localStorage.setItem(recentKey(owner,mode),JSON.stringify([term,...saved].slice(0,5))); }
  catch { /* Search also works when browser storage is unavailable. */ }
}
function available(team, memberId) {
  return !team.members.some(member => member.id === memberId) &&
    !team.outgoing.some(invite => invite.memberId === memberId);
}
function shareUrl(token) {
  const url = new URL('/',location.href);
  url.searchParams.set('teamInvite',token);
  return url.href;
}

export function createTeamInviter({body, api, getUser, screen, request, showTeam, isOpen}) {
  let view;
  const find = selector => body.querySelector(selector);

  function current(state) {
    const user = getUser();
    return state && state === view && isOpen() && user?.id === state.owner &&
      user.team?.id === state.teamId && user.team.leaderId === state.owner;
  }
  function stopSearch(state) {
    if (!state) return;
    clearTimeout(state.timer);
    state.version++;
  }
  function rememberSearch(state, query = state.query) {
    if (current(state) && query && state.lastSearch === query) {
      remember(state.owner,state.mode,query);
    }
  }
  function render() {
    const {mode} = view;
    const choices = Object.entries(modes).map(([value,label]) =>
      '<button type="button" class="acct-btn" data-act="team-mode" data-id="'+value+'" aria-pressed="'+
      (mode === value)+'">'+label+'</button>').join('');
    const modesBar = '<div class="ti-modes" role="group" aria-label="Invitation method">'+choices+'</div>';
    let contents;
    if (mode === 'email') {
      contents = '<form class="acct-form" data-team-form="email"><label class="acct-field"><span>Email address</span>'+
        '<input type="email" name="email" required maxlength="254" autocomplete="off" autocapitalize="none" spellcheck="false"></label>'+
        '<button type="submit" class="acct-btn acct-primary" data-ti-send>Send invitation</button></form>';
    } else if (mode === 'link') {
      contents = '<div class="acct-form"><p class="ti-hint">One person can join with this link.</p>'+
        '<label class="acct-field" data-ti-share hidden><span>Invitation link</span><input name="teamLink" readonly></label>'+
        '<button class="acct-btn acct-primary" type="button" data-act="team-link" data-ti-send>Create link</button></div>';
    } else {
      const name = mode === 'name';
      contents = '<form class="acct-form" data-team-form="search"><div class="ti-search">'+
        '<label class="acct-field"><span>'+(name ? 'Display name' : 'Member ID')+'</span>'+
        '<input name="teamQuery" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" '+
        'aria-controls="team-options" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="'+
        (name ? '48' : '64')+'" placeholder="'+(name ? 'Search by name' : 'Search by ID')+'"></label>'+
        '<div class="ti-suggestions" data-ti-suggestions hidden><div class="ti-recent" data-ti-caption></div>'+
        '<div id="team-options" role="listbox" aria-label="Search suggestions"></div></div></div>'+
        '<button type="submit" class="acct-btn acct-primary" data-ti-send disabled>Send invitation</button></form>';
    }
    screen('team-invite','Invite a teammate','<div class="team-inviter">'+modesBar+contents+
      '<p class="ti-status" role="status" aria-live="polite"></p><div class="acct-actions">'+
      '<button type="button" class="acct-btn acct-link" data-act="team">Back to team</button></div></div>');
    update();
  }

  function changeMode(mode) {
    const user = getUser();
    stopSearch(view);
    view = {owner:user.id, teamId:user.team.id, mode, query:'', searched:'', lastSearch:'', selected:null, members:[],
      focused:false, waiting:false, message:'', choices:[], active:-1, version:0, sending:false};
    render();
  }
  function open() {
    const user = getUser();
    if (!user?.team || user.team.leaderId !== user.id) return showTeam();
    changeMode('email');
  }
  function linkToken() {
    return view.token || getUser().team.outgoing.find(invite => invite.kind === 'link' && invite.token)?.token;
  }
  function markActive(scroll = false) {
    const field = find('[name=teamQuery]');
    const options = body.querySelectorAll('#team-options [role=option]');
    options.forEach((option,index) => option.setAttribute('aria-selected',String(index === view.active)));
    const active = options[view.active];
    if (active) {
      field.setAttribute('aria-activedescendant',active.id);
      if (scroll) active.scrollIntoView({block:'nearest'});
    } else field.removeAttribute('aria-activedescendant');
  }
  function update() {
    if (!current(view)) return;
    const team = getUser().team, full = !hasSpace(team);
    const send = find('[data-ti-send]');
    let message = view.message;
    if (view.mode === 'link') {
      const token = linkToken();
      const share = find('[data-ti-share]');
      share.hidden = !token;
      find('[name=teamLink]').value = token ? shareUrl(token) : '';
      send.textContent = token ? 'Copy link' : 'Create link';
      send.disabled = view.sending || (!token && full);
      if (full && !token) message = 'All five spots are filled or reserved.';
    } else if (view.mode === 'email') {
      send.disabled = view.sending || full;
      if (full) message = 'All five spots are filled or reserved.';
    } else {
      const field = find('[name=teamQuery]');
      if (view.selected && !available(team,view.selected.id)) {
        view.selected = null;
        view.message = message = 'This member already belongs to the team or has a pending invitation.';
      }
      const showOptions = view.focused && !view.selected && !full;
      const history = !view.query;
      view.choices = !showOptions ? [] : history ? recent(view.owner,view.mode) :
        view.members.filter(member => available(team,member.id));
      view.active = Math.min(view.active,view.choices.length - 1);
      const expanded = view.choices.length > 0;
      find('[data-ti-suggestions]').hidden = !expanded;
      find('[data-ti-caption]').textContent = history ? 'Recent searches' : '';
      const list = find('#team-options');
      list.innerHTML = view.choices.map((choice,index) => {
        const name = escape(history ? choice : choice.name);
        const id = history ? '' : 'ID '+escape(publicId(choice.id));
        const label = history ? name : name+', '+id;
        const content = history ? name : '<span>'+name+'</span> <small>'+id+'</small>';
        return '<button type="button" tabindex="-1" role="option" id="team-option-'+index+'" data-act="team-pick" '+
          'data-id="'+index+'" aria-label="'+label+'">'+content+'</button>';
      }).join('');
      field.setAttribute('aria-expanded',String(expanded));
      markActive();
      send.disabled = view.sending || full || !view.selected;
      if (full) message = 'All five spots are filled or reserved.';
      else if (view.selected) message = view.mode === 'name' ? 'ID '+publicId(view.selected.id) : view.selected.name;
      else if (view.waiting) message = 'Searching…';
      else if (!message && showOptions && !history && view.searched === view.query) {
        message = expanded ? view.choices.length+' '+(view.choices.length === 1 ? 'member found' : 'members found') : 'No members found.';
      }
    }
    const status = find('.ti-status');
    if (status.textContent !== message) status.textContent = message;
  }
  async function lookup(state) {
    clearTimeout(state.timer);
    if (!current(state) || !searchMode(state.mode) || !validTerm(state.mode,state.query) ||
        state.selected || !hasSpace(getUser().team)) return;
    if (state.query === state.searched) return;
    const version = ++state.version;
    state.searched = state.query;
    state.lastSearch = state.query;
    state.waiting = true;
    state.message = '';
    update();
    try {
      const params = new URLSearchParams({teamId:state.teamId,mode:state.mode,q:state.query});
      const result = await api('team/search?'+params);
      if (!current(state) || state.version !== version) return;
      state.members = result.members;
    } catch (error) {
      if (!current(state) || state.version !== version) return;
      state.searched = '';
      state.message = error.message || 'Search failed. Press Enter to retry.';
    } finally {
      if (current(state) && state.version === version) {
        state.waiting = false;
        update();
      }
    }
  }
  function input(target) {
    if (!current(view)) return;
    if (view.mode === 'email' && target.name === 'email' && view.message) {
      view.message = '';
      update();
      return;
    }
    if (!searchMode(view.mode) || target.name !== 'teamQuery') return;
    const query = target.value.trim();
    if (!query) rememberSearch(view,view.lastSearch);
    stopSearch(view);
    Object.assign(view,{query,focused:true,selected:null,members:[],active:-1,waiting:false,searched:'',message:''});
    if (query && validTerm(view.mode,query)) {
      view.timer = setTimeout(lookup,180,view);
    } else if (query) {
      view.message = view.mode === 'id' ? 'Enter a member ID or part of one.' : 'Use up to 48 characters.';
    }
    update();
  }
  function choose(index) {
    const choice = view.choices[index];
    if (!choice) return;
    const field = find('[name=teamQuery]');
    field.focus();
    if (typeof choice === 'string') {
      field.value = choice;
      input(field);
      void lookup(view);
      rememberSearch(view);
    } else {
      rememberSearch(view);
      view.selected = choice;
      field.value = view.mode === 'name' ? choice.name : publicId(choice.id);
      update();
      find('[data-ti-send]').focus();
    }
  }
  function send(path, data, done) {
    const state = view;
    if (state.sending || !hasSpace(getUser().team)) return;
    state.sending = true;
    update();
    Promise.resolve(request(path,{teamId:state.teamId,...data,expectedMemberId:state.owner},(user,_welcome,result) => {
      if (current(state) && user.id === state.owner) done(result);
    })).finally(() => {
      state.sending = false;
      if (current(state)) update();
    });
  }
  function submit(form) {
    if (!current(view) || view.sending || !hasSpace(getUser().team)) return;
    if (view.mode === 'email' && form.dataset.teamForm === 'email') {
      if (!form.reportValidity()) return;
      const target = form.elements.email.value.trim().toLowerCase();
      if (getUser().team.outgoing.some(invite => invite.kind === 'email' && invite.name?.toLowerCase() === target)) {
        view.message = 'An invitation is already pending for this email.';
        update();
      } else send('team/invite',{target},() => showTeam());
    } else if (searchMode(view.mode) && form.dataset.teamForm === 'search') {
      if (!view.selected) {
        void lookup(view);
        rememberSearch(view);
        return;
      }
      if (available(getUser().team,view.selected.id)) {
        rememberSearch(view);
        send('team/invite',{target:view.selected.id},() => showTeam());
      }
    }
  }
  async function copyLink(state, token) {
    try {
      await navigator.clipboard.writeText(shareUrl(token));
      if (!current(state) || linkToken() !== token) return;
      state.message = 'Link copied.';
    } catch {
      if (!current(state) || linkToken() !== token) return;
      const field = find('[name=teamLink]');
      field.focus();
      field.select();
      state.message = 'Copy the selected link to share it.';
    }
    update();
  }
  function click(action, target) {
    if (!current(view) || view.sending) return;
    if (action === 'team-mode' && Object.hasOwn(modes,target.dataset.id) && target.dataset.id !== view.mode) {
      rememberSearch(view);
      changeMode(target.dataset.id);
      find('[name=teamQuery]')?.focus();
    } else if (action === 'team-pick' && searchMode(view.mode)) {
      choose(Number(target.dataset.id));
    } else if (action === 'team-link' && view.mode === 'link') {
      const token = linkToken();
      if (token) void copyLink(view,token);
      else send('team/link',{},result => {
        view.token = result.token;
        update();
        find('[name=teamLink]').focus();
        find('[name=teamLink]').select();
      });
    }
  }
  body.addEventListener('focusin', event => {
    if (!current(view) || event.target.name !== 'teamQuery') return;
    view.focused = true;
    update();
  });
  body.addEventListener('focusout', event => {
    if (!current(view) || event.target.name !== 'teamQuery') return;
    view.focused = false;
    if (!view.selected) void lookup(view);
    rememberSearch(view);
    update();
  });
  // Keep focus on the combobox until its option receives the click (also on touchscreens).
  body.addEventListener('pointerdown', event => {
    if (current(view) && event.target.closest('[data-act="team-pick"]')) event.preventDefault();
  });
  body.addEventListener('keydown', event => {
    if (!current(view) || event.target.name !== 'teamQuery' || event.isComposing) return;
    if (!view.focused && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      view.focused = true;
      update();
    }
    const count = view.choices.length;
    if (count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? view.active + 1 : (view.active === -1 ? count - 1 : view.active - 1);
      view.active = (next + count) % count;
      markActive(true);
    } else if (event.key === 'Enter' && !view.selected) {
      event.preventDefault();
      if (view.active !== -1) choose(view.active);
      else { void lookup(view); rememberSearch(view); }
    } else if (event.key === 'Escape') {
      rememberSearch(view);
      if (count) {
        event.preventDefault();
        event.stopPropagation();
        view.focused = false;
        update();
      }
    }
  });
  function refresh() {
    if (!isOpen()) return;
    if (!current(view)) {
      stopSearch(view);
      view = null;
      showTeam();
    } else {
      if (view.token && !getUser().team.outgoing.some(invite => invite.token === view.token)) view.token = '';
      update();
    }
  }
  return {open,click,submit,input,refresh};
}
