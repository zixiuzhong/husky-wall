import { readWelcome, saveWelcome, startWallTour } from './tour.js';
import { createTeamPanel } from './team-panel.js';
import { createTeamInviter } from './team-inviter.js';
import { createBottleShelf } from './bottle-shelf.js';
import { inkState } from './ink-vessel.js';
import {campusEmailEligible,CAMPUS_EMAIL_DOMAINS} from './campus-email.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

function button(action, label, style = '', id = '') {
  return '<button type="button" class="acct-btn '+style+'" data-act="'+action+'" data-id="'+escape(id)+'">'+escape(label)+'</button>';
}
function input(name, label, attrs, value = '') {
  return '<label class="acct-field"><span>'+label+'</span><input name="'+name+'" '+attrs+' value="'+escape(value)+'"></label>';
}
const formatInk = new Intl.NumberFormat('en-US');

function walletBalance(ink, draftCost) {
  const state = inkState(ink, draftCost);
  const amount = state.unlimited ? '<strong><span aria-hidden="true">∞</span><span class="sr-ink-status">Unlimited</span></strong>' :
    '<strong>'+formatInk.format(state.left)+'</strong><span>of '+formatInk.format(state.capacity)+'</span>';
  const draft = state.cost ? '<small>Draft · '+formatInk.format(state.cost)+' Ink'+
    (state.over ? ' · '+formatInk.format(state.over)+' over budget' : '')+'</small>' : '';
  return '<div class="wallet-balance"><dl><dt>Available Ink</dt><dd>'+amount+'</dd></dl>'+draft+'</div>';
}

export function createAccountUI({dialog, api, getUser, setUser, getDraftCost = () => 0, onSignOut, onNotifications, notify}) {
  const body = dialog.querySelector('#dialog-body') || dialog.appendChild(document.createElement('div'));
  dialog.classList.add('account-sheet');
  let page = '', revision = 0, held = null, nextAction = null, lastPrompt = '', rendered = '';
  let editRevision = null, pendingOwnerChange = null, sourceAction = '';
  let authStep = null, resendTimer;
  let disposeTour = null, tourOwner = null, welcome = null, returnAction = '';
  const sources = {'text':'[data-tool="text"]','draw':'[data-tool="draw"]','pdf':'[data-tool="pdf"]',
    map:'#map-btn',invite:'#invite-ticket',profile:'#profile-btn',check:'#mascot-btn'};
  let registration = {email:'', inviteCode:new URL(location.href).searchParams.get('invite') || ''};
  const teamPanel = createTeamPanel({body,screen,getUser,button,escape,change:teamChange,goToTeam:showTeam,
    signIn:teamSignIn,api,isCurrent:target=>page===target && dialog.open});
  const teamInviter = createTeamInviter({body,api,getUser,screen,request,showTeam,isOpen:()=>page==='team-invite' && dialog.open});
  const bottles = createBottleShelf({body,screen,getUser,request});

  function teamSignIn(after = showTeam) {
    sourceAction = 'team';
    nextAction = after;
    showAuth();
  }
  function showTeam() {
    if (!getUser()) return teamSignIn();
    teamPanel.show();
  }
  function showBottles() {
    if (!getUser()) {
      sourceAction='bottles';
      nextAction=showBottles;
      showAuth();
    } else bottles.show();
  }
  function teamChange(action, data, after) {
    if (getUser()) void request('team/'+action,{...data,expectedMemberId:getUser().id},after);
  }
  const authKey = 'huskywall.email-step';
  // The code and the server's verification proof never enter browser storage.
  try { authStep = JSON.parse(sessionStorage.getItem(authKey)); } catch {}

  function dayKey(user) {
    return user.id + '-' + new Date().toLocaleDateString('en-CA', {timeZone:'America/New_York'});
  }
  function shouldPrompt(user) {
    return user && !user.checkedIn && dayKey(user) !== lastPrompt;
  }
  function stateKey(user) {
    return JSON.stringify([user?.id, user?.name, user?.checkedIn, user?.streak, user?.ink, user?.coupons,
      user?.unreadComments, user?.friends, user?.pool, user?.team, user?.teamInvites, user?.bottles, user?.ownerInk, user?.isAdmin, user?.checkInPreview?.today.date]);
  }
  function close(resume = true) {
    if (page === 'team-join') teamPanel.forgetLink();
    teamPanel.disposeTanks();
    bottles.dispose();
    stopTour();
    clearTimeout(resendTimer);
    const action = resume && getUser() ? nextAction : null;
    nextAction = null;
    page = '';
    revision++;
    if (dialog.open) dialog.close();
    if (returnAction) updateReturnAction('');
    sourceAction = '';
    const memberId = getUser()?.id;
    if (action) queueMicrotask(()=>{if (getUser()?.id === memberId) action();});
  }
  function updateReturnAction(action) {
    const url = new URL(location.href);
    if (action) url.searchParams.set('wallAccount',action);
    else if (url.searchParams.get('wallAccount') === returnAction) url.searchParams.delete('wallAccount');
    returnAction=action;
    history.replaceState(history.state,'',url);
  }
  function stopTour() {
    disposeTour?.();
    disposeTour=null;
    tourOwner=null;
    welcome=null;
  }
  function finishTour() {
    const record=welcome, owner=tourOwner;
    stopTour();
    if (record && getUser()?.id === owner) {
      saveWelcome(owner,null);
      if (!getUser().checkedIn) { showCheckIn(); return; }
      close();
    } else close(false);
  }
  function presentTour(record) {
    if (page === 'tour') return;
    const user=getUser();
    tourOwner=user?.id ?? null;
    welcome=record;
    if (record?.action === 'bottles' || record?.action === 'wallet') {
      sourceAction='bottles';
      nextAction=showBottles;
      updateReturnAction('bottles');
    } else if (record?.action === 'team') {
      sourceAction='team';
      const token=new URL(location.href).searchParams.get('teamInvite');
      nextAction=token ? ()=>void teamPanel.preview(token) : showTeam;
      updateReturnAction('team');
    } else if (record && Object.hasOwn(sources,record.action)) {
      sourceAction=record.action;
      if (sourceAction !== 'check') {
        const selector=sources[sourceAction];
        nextAction ||= () => document.querySelector(selector)?.click();
        updateReturnAction(sourceAction);
      } else nextAction=null;
    }
    teamPanel.disposeTanks();
    page='tour';
    revision++;
    // Keep an interrupted post or a specific team invitation ahead of optional detours.
    const canOpenTeam=!record || (!nextAction && !record.action);
    disposeTour=startWallTour({
      dialog,body,step:record?.step ?? 0,campusWelcome:Boolean(record && user?.coupons?.some(c=>c.reason==='Northeastern email')),
      finishLabel:record && !user?.checkedIn ? 'Check in' : 'Done',
      onFinish:finishTour,
      onOpenTeam:canOpenTeam ? () => {
        if (!record) {
          close(false);
          showTeam();
          return;
        }
        nextAction=showTeam;
        updateReturnAction('team');
        finishTour();
      } : undefined,
      onStep(step) {
        if (record) {record.step=step;saveWelcome(tourOwner,record);}
      }
    });
  }
  function showTour() { if (!dialog.open) presentTour(null); }
  function takeGuideLink() {
    const url=new URL(location.href);
    if (url.searchParams.get('guide') !== '1') return false;
    url.searchParams.delete('guide');
    history.replaceState(history.state,'',url);
    return !['teamInvite','wallAccount','invite','replyTo'].some(param=>url.searchParams.has(param));
  }
  function screen(name, title, contents, focus = '') {
    if (disposeTour) stopTour();
    clearTimeout(resendTimer);
    const same = name === page && dialog.open;
    const focused = same ? document.activeElement : null;
    const previousAction = focused?.dataset?.act, previousId = focused?.dataset?.id;
    teamPanel.disposeTanks();
    bottles.dispose();
    page = name;
    rendered = stateKey(getUser());
    revision++;
    const heading='<h2 id="account-title" tabindex="-1">'+escape(title)+'</h2>';
    const headingContent=name==='profile' ? '<div class="profile-name-line">'+heading+
      button('edit-name','Edit name','acct-link acct-small profile-edit')+'</div>' : heading;
    body.innerHTML = '<section class="acct-page"><header class="acct-heading">'+headingContent+
      '<button type="button" class="acct-close" data-act="close" aria-label="Close">×</button></header>'+
      contents+'<div id="account-error" class="acct-error" role="alert"></div></section>';
    dialog.setAttribute('aria-labelledby', 'account-title');
    if (!dialog.open) dialog.showModal();
    let target = same && previousAction && [...body.querySelectorAll('[data-act]')].find(el =>
      el.dataset.act === previousAction && el.dataset.id === previousId);
    target ||= (focus && body.querySelector(focus)) || body.querySelector('h2');
    target.focus({preventScroll:true});
    if (!same) dialog.scrollTop = 0;
  }
  function guard(action) {
    const user = getUser();
    if (!user) {
      nextAction = action;
      sourceAction = Object.keys(sources).find(key => document.activeElement?.matches(sources[key])) || '';
      showAuth();
    } else if (shouldPrompt(user)) {
      nextAction = action === showCheckIn ? null : action;
      showCheckIn();
    } else action();
  }

  function saveAuthStep(step) {
    authStep = step;
    try {
      if (step) sessionStorage.setItem(authKey,JSON.stringify(step));
      else sessionStorage.removeItem(authKey);
    } catch { /* The dialog also works without tab storage. */ }
  }
  function showAuth() {
    if (!returnAction) updateReturnAction(sourceAction || 'open');
    if (authStep?.email && authStep.expires > Date.now()) {
      if (authStep.stage === 'code') return showCode();
      if (authStep.stage === 'profile' || authStep.stage === 'legacy') return showAccountDetails();
    }
    showEmail();
  }
  const campusOffer='Sign up with your @northeastern.edu email or another eligible campus address for this one-time ticket.';
  const campusMatch='This campus email qualifies for the one-time welcome ticket.';
  function campusOfferCard(email) {
    const domains=CAMPUS_EMAIL_DOMAINS.map(domain=>'<li>@'+escape(domain)+'</li>').join('');
    return '<aside class="campus-offer"><strong class="campus-value">+50 Ink</strong><div>'+
      '<strong>Northeastern welcome ticket</strong>'+
      '<p id="campus-offer-copy" aria-live="polite">'+(campusEmailEligible(email)?campusMatch:campusOffer)+'</p>'+
      '<details><summary>Eligible email addresses</summary><ul>'+domains+'</ul></details></div></aside>';
  }
  function campusTicket(user) {
    const ticket=user?.coupons?.find(item=>item.reason==='Northeastern email');
    if (!ticket) return '';
    return '<section class="campus-offer campus-earned"><strong class="campus-value">+'+escape(ticket.amount)+
      ' Ink</strong><div><strong>Northeastern welcome ticket</strong><p>Use it to add Ink to today’s tank.</p>'+
      button('redeem','Use ticket','acct-primary acct-small',ticket.id)+'</div></section>';
  }
  function showEmail() {
    registration.email = authStep?.email || registration.email;
    if (authStep && authStep.expires <= Date.now()) saveAuthStep(null);
    screen('auth-email','Sign in to Husky Wall',
      '<form class="acct-form" data-auth="email">'+
      input('email','Email address','type="email" autocomplete="email" autocapitalize="none" spellcheck="false" required maxlength="254" aria-describedby="campus-offer-copy"',registration.email)+
      campusOfferCard(registration.email)+
      '<button class="acct-btn acct-primary" type="submit">Email me a code</button></form>','[name=email]');
  }
  function updateResend() {
    clearTimeout(resendTimer);
    if (!authStep || page !== 'auth-code' || !dialog.open) return;
    const control = body.querySelector('[data-act=resend-code]');
    const seconds = Math.max(0,Math.ceil((authStep.resendAt - Date.now()) / 1000));
    control.disabled = seconds > 0 || held === revision;
    control.textContent = seconds ? 'Resend in '+seconds+'s' : 'Resend code';
    if (seconds) resendTimer = setTimeout(updateResend,1000);
  }
  function showCode() {
    screen('auth-code','Check your email',
      '<p class="acct-identity" id="code-help">Enter the 6-digit code we sent to <strong>'+escape(authStep.email)+'</strong>.</p>'+
      '<form class="acct-form" data-auth="code">'+
      input('code','Verification code','class="acct-otp" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required aria-describedby="code-help"')+
      '<button class="acct-btn acct-primary" type="submit">Verify code</button></form>'+
      '<div class="acct-actions">'+button('change-email','Change email','acct-link')+button('resend-code','Resend code','acct-link')+'</div>',
      '[name=code]');
    updateResend();
  }
  function showAccountDetails() {
    const legacy = authStep.stage === 'legacy';
    const fields = legacy ?
      '<p>Enter your original wall password once to keep your posts and Ink. Next time, your email code is all you need.</p>'+
      input('legacyPassword','Original wall password','type="password" autocomplete="current-password" required maxlength="128"') :
      input('name','Display name','required maxlength="48" autocomplete="nickname"')+
      '<details class="acct-code" '+(registration.inviteCode ? 'open' : '')+'><summary>Invite code (optional)</summary>'+
      input('inviteCode','Invite code','maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false"',registration.inviteCode)+'</details>';
    screen('auth-details',legacy ? 'Welcome back' : 'Join Husky Wall',
      '<p class="acct-identity">'+escape(authStep.email)+'</p>'+
      (!legacy && campusEmailEligible(authStep.email) ? '<p class="campus-verified">Campus email verified · +50 Ink welcome offer</p>' : '')+
      '<form class="acct-form" data-auth="details">'+fields+
      '<button class="acct-btn acct-primary" type="submit">'+(legacy ? 'Sign in' : 'Create account')+'</button></form>'+
      '<div class="acct-actions">'+(legacy && authStep.canStartFresh ?
        button('fresh-account','Create a separate account','acct-link') : '')+
      button('change-email','Change email','acct-link')+'</div>',
      legacy ? '[name=legacyPassword]' : '[name=name]');
  }
  function sendCode(email) {
    void request('auth/request-code',{email},null,(result,visible)=>{
      const now = Date.now();
      registration.email = email;
      saveAuthStep({email,stage:'code',resendAt:now + result.retryAfter * 1000,expires:now + result.expiresIn * 1000});
      if (visible) showCode();
    });
  }
  function openRegistrationForInvite() {
    const url = new URL(location.href), code = url.searchParams.get('invite'), action = url.searchParams.get('wallAccount');
    const teamToken = url.searchParams.get('teamInvite');
    if (teamToken || action === 'team') {
      const resume = teamToken ? ()=>void teamPanel.preview(teamToken) : showTeam;
      if (welcome || page.startsWith('auth-')) { nextAction=resume; sourceAction='team'; return; }
      if (page === 'check' && dialog.open) { nextAction=resume; return; }
      if (!getUser() && action === 'team') { teamSignIn(resume); return; }
      if (action === 'team') updateReturnAction('team');
      resume();
      return;
    }
    if (action==='bottles' || action==='wallet') {
      sourceAction='bottles';
      updateReturnAction('bottles');
      if (welcome || page.startsWith('auth-') || (page==='check' && dialog.open)) {
        nextAction=showBottles;
        return;
      }
      showBottles();
      return;
    }
    if (welcome || page.startsWith('auth-')) return;
    if (action) {
      url.searchParams.delete('wallAccount');
      history.replaceState(history.state, '', url);
      if (Object.hasOwn(sources,action)) {
        sourceAction = action;
        const resume = () => document.querySelector(sources[action])?.click();
        if (getUser()) {
          if (dialog.open && page === 'check') { if (action !== 'check') nextAction=resume; }
          else resume();
          return;
        }
        nextAction = resume;
      }
    }
    if ((code || action) && !getUser()) {
      registration.inviteCode = code || '';
      void showAuth();
    }
  }
  function signedIn(user, newWelcome = null) {
    const url = new URL(location.href);
    url.searchParams.delete('invite');
    history.replaceState(history.state, '', url);
    registration = {email:'', inviteCode:''};
    saveAuthStep(null);
    if (newWelcome) {presentTour(newWelcome);return;}
    if (!user.checkedIn) {
      if (nextAction === showCheckIn || sourceAction === 'check') nextAction = null;
      showCheckIn();
    } else close();
  }
  async function request(path, data, after, intermediate) {
    if (held !== null) return;
    const start = revision, accountId = getUser()?.id;
    held = start;
    body.setAttribute('aria-busy','true');
    body.querySelector('.acct-error').textContent = '';
    const pendingButtons=[...body.querySelectorAll('button:not(.acct-close):not(:disabled)')];
    for (const btn of pendingButtons) btn.disabled = true;
    const authButton = path.startsWith('auth/') ? body.querySelector(
      path === 'auth/request-code' && page === 'auth-code' ? '[data-act=resend-code]' : 'button[type=submit]') : null;
    const originalLabel = authButton?.textContent;
    if (authButton) authButton.textContent = path === 'auth/request-code' ? 'Sending…' :
      path === 'auth/verify-code' ? 'Verifying…' : 'Signing in…';
    try {
      const result = await api(path, data);
      if (!Object.hasOwn(result,'user')) {
        if (!getUser()) intermediate?.(result,start === revision && dialog.open);
        return;
      }
      const newWelcome = result.isNew && result.user ? {step:0,action:start === revision && dialog.open ? sourceAction : ''} : null;
      if (path.startsWith('auth/') || path === 'logout') saveAuthStep(null);
      if (newWelcome) saveWelcome(result.user.id,newWelcome);
      if (getUser()?.id === accountId) {
        setUser(result.user);
        if (path === 'logout') onSignOut?.();
      }
      if (start === revision && dialog.open && getUser()?.id === result.user?.id) after?.(result.user,newWelcome,result);
    } catch (error) {
      if (start === revision && dialog.open) {
        const message = body.querySelector('.acct-error');
        message.textContent = error.message || 'Try again.';
        if (path === 'auth/verify-code' && (error.status === 400 || error.status === 401)) {
          const code = body.querySelector('[name=code]');
          code.setAttribute('aria-invalid','true');
          code.setAttribute('aria-describedby','code-help account-error');
          code.focus();
          code.select();
        }
        if (path === 'auth/finish' && (error.status === 401 || error.status === 409)) {
          message.insertAdjacentHTML('beforeend',button('restart-auth','Get a new code','acct-link'));
        }
        if (path === 'auth/request-code' && page === 'auth-code' && authStep && error.retryAfter > 0) {
          saveAuthStep({...authStep,resendAt:Date.now() + error.retryAfter * 1000});
        }
      } else notify?.(error.message || 'Try again.');
    } finally {
      held = null;
      body.removeAttribute('aria-busy');
      if (authButton?.isConnected) authButton.textContent = originalLabel;
      for (const btn of pendingButtons) if (btn.isConnected) btn.disabled = false;
      if (page === 'auth-code') updateResend();
    }
  }
  body.addEventListener('submit', event => {
    if (page === 'team-invite' || event.target.matches('form[data-create-team]')) {
      event.preventDefault();
      if (held !== null) return;
      if (page === 'team-invite') teamInviter.submit(event.target);
      else teamChange('create',{name:event.target.elements.name.value.trim()},showTeam);
      return;
    }
    if (event.target.matches('form[data-display-name]')) {
      event.preventDefault();
      const owner=event.target.dataset.displayName, member=getUser();
      if (page!=='edit-name' || !member || owner!==member.id) return;
      const field=event.target.elements.displayName, name=field.value.trim();
      if (!name || name.length>48) {
        field.setAttribute('aria-invalid','true');
        body.querySelector('.acct-error').textContent='Enter a display name of 1–48 characters.';
        field.focus();
        return;
      }
      if (name===member.name) {showProfile(true);return;}
      void request('me/name',{name,expectedMemberId:owner},()=>{showProfile(true);notify?.('Name updated.');});
      return;
    }
    if (event.target.matches('form[data-owner]')) {
      event.preventDefault();
      const form = event.target;
      const mode = form.elements.mode.value, cap = mode === 'limited' ? form.elements.cap.valueAsNumber : null;
      const key = JSON.stringify([getUser()?.id, editRevision, mode, cap]);
      if (pendingOwnerChange?.key !== key) pendingOwnerChange = {key, requestId: crypto.randomUUID()};
      void request('owner/ink', {mode, cap, revision: editRevision, requestId: pendingOwnerChange.requestId}, () => {
        pendingOwnerChange = null; showProfile();
      });
      return;
    }
    if (!event.target.matches('form[data-auth]')) return;
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    if (page === 'auth-email') {
      const email = data.email.trim();
      if (authStep && authStep.expires > Date.now() && authStep.email.toLowerCase() === email.toLowerCase()) {
        showAuth();
      } else sendCode(email);
    } else if (page === 'auth-code') {
      void request('auth/verify-code',{email:authStep.email,code:data.code},signedIn,(result,visible)=>{
        if (!result.needsProfile && !result.needsLegacyPassword) throw new Error('Please request a new code.');
        saveAuthStep({...authStep,stage:result.needsProfile ? 'profile' : 'legacy',
          canStartFresh:result.canStartFresh === true,expires:Date.now() + result.expiresIn * 1000});
        if (visible) showAccountDetails();
      });
    } else if (page === 'auth-details') {
      if (authStep.stage === 'profile') registration.inviteCode = data.inviteCode || '';
      void request('auth/finish',{...data,email:authStep.email},signedIn);
    }
  });

  function huskyTickets(coupons) {
    if (!coupons.length) return '';
    const groups = new Map();
    for (const coupon of coupons) {
      const key = JSON.stringify([coupon.reason,coupon.amount]);
      const group = groups.get(key);
      if (group) group.count++;
      else groups.set(key,{id:coupon.id,amount:coupon.amount,reason:coupon.reason,count:1});
    }
    let earned='', items='', otherCount=0;
    for (const ticket of groups.values()) {
      if (ticket.reason==='Friend invitation') {
        earned+='<section class="referral-ticket" aria-label="Friend invitation">'+
          '<div class="referral-value"><b>+'+escape(ticket.amount)+'</b><span>Ink</span></div>'+
          '<div class="referral-details"><strong>Friend invitation</strong><span>'+formatInk.format(ticket.count)+
          (ticket.count===1?' ticket ready':' tickets ready')+'</span>'+
          button('redeem','Use ticket','acct-primary',ticket.id)+'</div></section>';
      } else {
        otherCount+=ticket.count;
        items+='<li><span class="ticket-amount">+'+escape(ticket.amount)+' Ink</span> '+
          '<span>'+escape(ticket.reason)+(ticket.count>1?' × '+ticket.count:'')+'</span>'+
          button('redeem','Use ticket','acct-link acct-small',ticket.id)+'</li>';
      }
    }
    if (!otherCount) return earned;
    const label=otherCount===1?'1 Ink ticket':otherCount+' Ink tickets';
    return earned+'<aside class="husky-message"><strong>'+label+'</strong><ul class="husky-tickets">'+items+'</ul></aside>';
  }

  const rewardDate = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
  function shortDate(date) { return rewardDate.format(new Date(date+'T12:00:00Z')); }

  function checkInCycle({cycle, today}) {
    if (!cycle) return '';
    const stamps = cycle.days.map(day => {
      const current = day.date === today.date;
      const state = day.checkedIn ? 'complete' : current ? 'ready' : 'upcoming';
      const description = 'Day '+day.cycleDay+', '+shortDate(day.date)+', +'+day.rewardInk+' Ink, '+
        (current ? 'today, ' : '')+(day.checkedIn ? 'claimed' : current ? 'ready to claim' : 'upcoming');
      return '<li class="cycle-step '+state+(day.baseIncrease ? ' milestone' : '')+'" '+
        (current ? 'aria-current="date" ' : '')+'aria-label="'+escape(description)+'" title="'+escape(description)+'">'+
        '<span class="cycle-box" aria-hidden="true">'+escape(day.cycleDay)+(day.checkedIn ? '<i>✓</i>' : '')+'</span>'+
        '<span class="cycle-ink" aria-hidden="true">+'+escape(day.rewardInk)+'</span>'+
        (current ? '<small class="cycle-today" aria-hidden="true">Today</small>' : '')+'</li>';
    }).join('');
    const last = cycle.days.at(-1);
    const baseBonus = '+'+escape(last.baseIncrease)+' daily base Ink';
    const milestone = last.checkedIn ? baseBonus+' from <time datetime="'+escape(last.baseEffectiveDate)+'">'+
      shortDate(last.baseEffectiveDate)+'</time>' : 'Day 7 unlocks '+baseBonus;
    return '<section class="check-cycle"><header><h3>Week '+escape(cycle.number)+'</h3><span>'+milestone+'</span></header>'+
      '<ol aria-label="Seven-day Ink rewards">'+stamps+'</ol></section>';
  }

  function forecast({upcoming}) {
    const rewards = upcoming.map((day, index) =>
      '<li><time datetime="'+escape(day.date)+'">'+(index === 0 ? 'Tomorrow' : shortDate(day.date))+'</time>'+
      '<strong>+'+escape(day.rewardInk)+' Ink</strong></li>').join('');
    return '<details class="check-forecast"><summary>Next three days</summary><ol>'+rewards+'</ol></details>';
  }

  function replayHusky() {
    const pet = body.querySelector('.check-mascot');
    if (!pet) return;
    pet.classList.remove('reacting');
    // Restart the short sprite animation even if a previous wave is in flight.
    void pet.offsetWidth;
    pet.classList.add('reacting');
  }

  function showCheckIn(focusClaim = false) {
    const user = getUser();
    if (!user) return guard(showCheckIn);
    lastPrompt = dayKey(user);
    const preview = user.checkInPreview;
    const today = preview.today;
    const done = today.checkedIn;
    const streak = user.streak ? escape(user.streak)+'-day streak' : 'First check-in';
    const action = done ? button('close','Done','acct-primary') : button('feed','Check in','acct-primary');
    const petLabel = done ? 'Replay Husky catching a treat' : 'Wave to Husky';
    screen('check', 'Daily check-in', '<div class="check-card'+(focusClaim === true && done ? ' just-claimed' : '')+'">'+
      '<div class="check-hero"><div class="check-summary" tabindex="-1" role="group" aria-label="'+
      escape((done ? 'Claimed today, ' : 'Today, ')+'+'+today.rewardInk+' Ink. '+streak)+'">'+
      '<p>'+streak+'</p><h3>+'+escape(today.rewardInk)+' <span>Ink</span></h3>'+
      (done ? '<span class="check-claimed">✓ Claimed today</span>' : '')+'</div>'+
      '<button type="button" class="check-mascot" data-act="husky-replay" aria-label="'+petLabel+'" title="'+petLabel+'">'+
      '<span class="hoodie-husky '+(done?'fed':'')+'" aria-hidden="true"></span></button></div>'+
      checkInCycle(preview)+'<div class="acct-actions check-actions">'+action+'</div>'+forecast(preview)+campusTicket(user)+huskyTickets(user.coupons.filter(c=>c.reason!=='Northeastern email'))+'</div>',
      focusClaim === true && done ? '.check-summary' : '');
  }
  function editName() {
    const user=getUser();
    if (!user) return guard(showProfile);
    screen('edit-name','Edit name','<form class="acct-form" data-display-name="'+escape(user.id)+'">'+
      input('displayName','Display name','autocomplete="nickname" maxlength="48" required aria-describedby="account-error"',user.name)+
      '<div class="profile-name-actions">'+button('cancel-name','Cancel','acct-link')+
      '<button class="acct-btn acct-primary" type="submit">Save name</button></div></form>','[name=displayName]');
  }
  function showProfile(focusEdit=false) {
    const user = getUser();
    if (!user) return guard(showProfile);
    screen('profile', user.name, '<p class="acct-identity">'+escape(user.email)+'<br>ID '+
      escape(user.id.slice(0,8).toUpperCase())+'</p>'+walletBalance(user.ink,getDraftCost())+campusTicket(user)+'<div class="acct-menu">'+
      button('bottles','Bottles')+teamMenuButton(user)+
      (onNotifications ? button('notifications','Comment inbox'+(user.unreadComments?' · '+user.unreadComments+' unread':'')) : '')+
      ((!user.team && (user.pool || user.friends?.length)) ? button('pool',user.pool ? 'Sharing with '+user.pool.partnerName : 'Share a tank') : '')+
      (user.isAdmin === true ?
        (user.ownerInk ? button('owner','Owner Ink settings') : '')+
        '<a class="acct-btn" href="/labs/activity.html#directory">Manage members &amp; Ink</a>'+
        '<a class="acct-btn" href="/labs/brushes.html">Brush, Ink &amp; bottle studios</a>' : '')+
      '</div>'+button('logout','Sign out','acct-link'),focusEdit===true?'[data-act="edit-name"]':'');
  }
  function teamMenuButton(user) {
    const count = user.teamInvites?.length ?? 0;
    return button('team',count ? 'Team · '+count+(count === 1 ? ' invitation' : ' invitations') : 'Team');
  }
  function showOwner() {
    const user = getUser(), settings = user?.ownerInk;
    if (user?.isAdmin !== true || !settings) return showProfile();
    editRevision = settings.revision;
    const options = [['unlimited','Unlimited'], ['limited','Custom daily cap'], ['standard','Standard tank']];
    const radios = options.map(([value,label]) => '<label><input type="radio" name="mode" value="'+value+'" '+
      (settings.mode === value ? 'checked' : '')+'><span>'+label+'</span></label>').join('');
    screen('owner', 'Owner Ink', '<form data-owner class="acct-form"><fieldset class="acct-modes"><legend>Personal posting allowance</legend>'+
      radios+'</fieldset><div data-owner-cap>'+input('cap','Daily cap','type="number" min="0" max="9007199254740991" step="1" inputmode="numeric"',
        settings.cap ?? user.ink.personalCapacity ?? 50)+'</div><p data-owner-hint></p><div class="acct-actions">'+
      '<button type="submit" class="acct-btn acct-primary"></button>'+button('profile','Cancel','acct-link')+'</div></form>');
    updateOwnerForm();
  }
  function updateOwnerForm() {
    const form = body.querySelector('form[data-owner]');
    if (!form) return;
    const mode = form.elements.mode.value, limited = mode === 'limited';
    form.querySelector('[data-owner-cap]').hidden = !limited;
    form.elements.cap.disabled = !limited;
    form.elements.cap.required = limited;
    form.querySelector('[type="submit"]').textContent = limited ? 'Save & refill' : 'Save';
    form.querySelector('[data-owner-hint]').textContent = limited ?
      'Saving refills your personal Ink to this cap now and each Boston midnight. Shared Ink stays separate.' :
      mode === 'unlimited' ? 'Your own posts use unlimited Ink. Friends can use only the ordinary shared balance.' :
      'Use your regular daily balance, check-in rewards and shared tank.';
  }
  body.addEventListener('input', event => {
    if (page==='edit-name' && event.target.name==='displayName') {
      event.target.removeAttribute('aria-invalid');
      body.querySelector('.acct-error').textContent='';
      return;
    }
    if (page==='auth-email' && event.target.name==='email') {
      const copy=body.querySelector('#campus-offer-copy'), text=campusEmailEligible(event.target.value)?campusMatch:campusOffer;
      if (copy.textContent!==text) copy.textContent=text;
      return;
    }
    if (page === 'team-invite') { teamInviter.input(event.target); return; }
    if (page !== 'auth-code' || event.target.name !== 'code' || !event.target.hasAttribute('aria-invalid')) return;
    event.target.removeAttribute('aria-invalid');
    event.target.setAttribute('aria-describedby','code-help');
    body.querySelector('.acct-error').textContent = '';
  });
  body.addEventListener('change', event => {
    if (event.target.matches('form[data-owner] [name="mode"]')) updateOwnerForm();
  });
  function shareUrl() {
    const url = new URL(location.href);
    url.search = '';
    url.hash = '';
    const design = document.documentElement.dataset.design;
    if (['sketch','plan','ink'].includes(design)) url.searchParams.set('design',design);
    url.searchParams.set('invite',getUser().inviteCode);
    return url.href;
  }
  function showInvite() {
    const user=getUser();
    if (!user) return guard(showInvite);
    const hasReward=user.coupons.some(ticket=>ticket.reason==='Friend invitation');
    const tickets=huskyTickets(user.coupons);
    const offer='<div class="invite-reward"><span class="invite-value"><b>+50</b> Ink</span>'+
      '<p>You get one Ink ticket when a new friend joins with your link.</p></div>';
    screen('invite', 'Invite a friend', (hasReward?tickets:offer)+'<label class="acct-field"><span>Invitation link</span>'+
      '<input class="acct-share-url" readonly value="'+escape(shareUrl())+'"></label><div class="acct-actions">'+
      button('copy','Copy link',hasReward?'':'acct-primary')+'</div>'+(hasReward?'':tickets));
  }
  function showPool() {
    const user = getUser();
    const status = {outgoing:'Waiting for reply', used:'Already shared', active:'Sharing', incoming:'Offer received', available:'Available'};
    const friends = user.friends.map(friend => {
      const canShare = !user.pool && ['incoming','available'].includes(friend.status);
      return '<div class="acct-row"><span>'+escape(friend.name)+'</span>'+
        (canShare ? button('friend',friend.status === 'incoming' ? 'Accept' : 'Offer to share','acct-small',friend.id) :
          '<small>'+escape(status[friend.status])+'</small>')+'</div>';
    }).join('');
    screen('pool', 'Shared tank', (user.pool ? '' : '<p>Share once per invited friend. Both of you can use the combined Ink.</p>')+
      friends+'<div class="acct-actions">'+(user.pool ? button('confirm-leave','End sharing','acct-link') : '')+
      button('profile','Back to account','acct-link')+'</div>');
  }
  function refresh(previousUser, allowPrompt = true) {
    if (held !== null || isTeamPreviewOpen()) return;
    const user = getUser();
    if (page === 'tour') {
      if (!tourOwner || user?.id === tourOwner) return;
      nextAction=null;close(false);
    }
    if (previousUser && !user) {
      nextAction = null;
      if (page && dialog.open) showAuth();
      return;
    }
    if (allowPrompt && !dialog.open && takeGuideLink()) {
      presentTour(user ? readWelcome(user.id) : null);
      return;
    }
    if (!user) return;
    if (page.startsWith('auth-') && dialog.open) {
      signedIn(user, readWelcome(user.id));
      return;
    }
    if (!dialog.open) {
      if (allowPrompt) {
        const record=readWelcome(user.id);
        if (record) presentTour(record);
        else if (shouldPrompt(user)) showCheckIn();
      }
      return;
    }
    if (page==='edit-name' && previousUser?.id!==user.id) {showProfile();return;}
    if (rendered === stateKey(user)) return;
    if (page==='bottles') {
      if (previousUser?.id && previousUser.id!==user.id) {showBottles();return;}
      rendered=stateKey(user);
      bottles.refresh();
    } else if (page === 'owner' && (user.isAdmin !== true || user.ownerInk?.revision !== editRevision)) showOwner();
    else if (page === 'invite') showInvite();
    else if (page === 'profile') showProfile();
    else if (page === 'pool') showPool();
    else if (page === 'check') showCheckIn();
    else if (page === 'team-invite') teamInviter.refresh(previousUser);
    else if (page === 'team' || page === 'team-confirm' || page === 'team-link') {
      const changed = JSON.stringify([previousUser?.id,previousUser?.team,previousUser?.teamInvites,previousUser?.pool]) !==
        JSON.stringify([user.id,user.team,user.teamInvites,user.pool]);
      if (changed) showTeam();
    } else if (page === 'team-join') teamPanel.refreshPreview(previousUser);
  }

  body.addEventListener('click', event => {
    const target = event.target.closest('button[data-act]');
    if (!target || !page) return;
    const action = target.dataset.act;
    if (action === 'close') return close();
    if (held !== null) return;
    if (action === 'team') { showTeam(); return; }
    if (page === 'team-invite') { teamInviter.click(action,target); return; }
    if (action === 'team-inviter') { teamInviter.open(); return; }
    if (action.startsWith('team-')) { teamPanel.click(action,target); return; }
    switch (action) {
      case 'profile': showProfile(); break;
      case 'edit-name': editName(); break;
      case 'cancel-name': showProfile(true); break;
      case 'notifications': close(false);onNotifications?.();break;
      case 'change-email': showEmail(); break;
      case 'restart-auth':
        registration.email = authStep.email;
        saveAuthStep(null); showEmail(); sendCode(registration.email);
        break;
      case 'fresh-account':
        if (authStep?.stage === 'legacy' && authStep.canStartFresh) {
          saveAuthStep({...authStep,stage:'profile'}); showAccountDetails();
        }
        break;
      case 'resend-code': if (authStep && Date.now() >= authStep.resendAt) sendCode(authStep.email); break;
      case 'bottles': showBottles(); break;
      case 'owner': showOwner(); break;
      case 'invite': showInvite(); break;
      case 'pool': showPool(); break;
      case 'husky-replay': replayHusky(); break;
      case 'feed': void request('check-in',{},()=>{ showCheckIn(true); replayHusky(); }); break;
      case 'redeem': {
        const reopen=page==='check' ? showCheckIn : page==='profile' ? showProfile : showInvite;
        const ticket=getUser()?.coupons.find(coupon=>coupon.id===target.dataset.id);
        if (ticket) void request('coupons/redeem',{id:ticket.id},()=>{
          reopen();
          notify?.('+'+formatInk.format(ticket.amount)+' Ink added to today’s tank.');
        });
        break;
      }
      case 'friend': void request('pool',{friendId:target.dataset.id},showPool); break;
      case 'confirm-leave':
        screen('leave','End sharing?', '<p>Each person keeps their remaining Ink. You can share with this friend only once.</p>'+
          '<div class="acct-actions">'+button('leave','End sharing','acct-primary')+button('pool','Keep sharing','acct-link')+'</div>');
        break;
      case 'leave': void request('pool/leave',{},showProfile); break;
      case 'logout': void request('logout',{},()=>close(false)); break;
      case 'copy': {
        const url = shareUrl();
        Promise.resolve().then(()=>navigator.clipboard.writeText(url)).then(()=>{
          if (target.isConnected) target.textContent = 'Copied';
        }).catch(()=>{
          const field = body.querySelector('.acct-share-url');
          if (field) { field.focus(); field.select(); notify?.('Copy the selected invitation link.'); }
        });
        break;
      }
    }
  });
  dialog.addEventListener('cancel', event => {
    if (page) {event.preventDefault(); if(page === 'tour') finishTour(); else close();}
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog || !page) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  });
  function isTeamPreviewOpen() { return page === 'team-preview' && dialog.open; }
  return {guard, showBottles, showInvite, showProfile, showAuth, showCheckIn, showTeam, showTeamPreview:teamPanel.showPreview,
    updateTeamPreviewLayout:teamPanel.updatePreviewLayout, isTeamPreviewOpen, showTour, openRegistrationForInvite, refresh, close};
}
