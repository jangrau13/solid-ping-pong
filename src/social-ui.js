// UI pieces both apps share: login, follow requests, pod log, suggestions. Each app passes its
// own wording via setCopy() and styles everything with its own CSS.
import { login } from '@inrupt/solid-client-authn-browser';
import { podLog, follow, accept, decline, loadInbox, mediaUrl } from './solid.js';
import { loadSuggestions } from './feed.js';
import { handle } from './rdf.js';

export const DEFAULT_ISSUER = 'https://wiser-solid-xi.interactions.ics.unisg.ch/';

let t = {};
export const setCopy = (copy) => (t = copy);

// Tiny DOM builder. Text always goes in as text nodes, so pod content can't inject HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

export const hue = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
export const displayName = (webId, name) => name || handle(webId);

export const avatar = (webId, name) =>
  h('span', { class: 'avatar', style: `--h:${hue(webId)}`, title: webId }, displayName(webId, name).slice(0, 1).toUpperCase());

export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return `${Math.max(1, Math.floor(s))}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Fetch a video with the logged-in session once it scrolls into view.
const lazy = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (!e.isIntersecting) return;
  lazy.unobserve(e.target);
  mediaUrl(e.target.dataset.src).then((src) => (e.target.src = src)).catch(() => e.target.classList.add('broken'));
}), { rootMargin: '400px' });
export function lazyVideo(url, attrs) {
  const v = h('video', { playsinline: true, muted: true, preload: 'metadata', 'data-src': url, ...attrs });
  v.muted = true;
  lazy.observe(v);
  return v;
}

export const podLink = (url, label = t.openInPod) =>
  h('a', { class: 'pod-link', href: /^https?:/.test(url) ? url : '#', target: '_blank', rel: 'noopener', title: url }, label);

// Run an async action from a button, showing progress and errors on the button itself.
export async function busy(button, label, fn) {
  const old = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await fn();
  } catch (e) {
    console.error(e);
    alert(e.message);
    button.textContent = old;
    button.disabled = false;
  }
}

export function loginView() {
  const issuer = h('input', { value: localStorage.getItem('issuer') || DEFAULT_ISSUER, 'aria-label': t.loginServer });
  const go = () => {
    localStorage.setItem('issuer', issuer.value);
    login({ oidcIssuer: issuer.value, redirectUrl: location.href.split(/[?#]/)[0], clientName: t.appName });
  };
  return h('div', { class: 'login' },
    h('div', { class: 'logo' }, t.appName),
    h('h1', {}, t.loginTitle),
    h('p', { class: 'sub' }, t.loginSub),
    h('label', {}, t.loginServer, issuer),
    h('button', { class: 'primary', onclick: go }, t.loginButton),
    h('p', { class: 'muted' }, t.loginNote));
}

export function followButton(me, webId) {
  if (webId === me.webId) return null;
  const known = me.knows.includes(webId);
  const btn = h('button', { class: known ? 'ghost' : 'primary', disabled: known }, known ? t.following : t.follow);
  btn.addEventListener('click', () => busy(btn, t.sending, async () => {
    await follow(me, webId);
    btn.textContent = t.requested;
    btn.className = 'ghost';
  }));
  return btn;
}

export function inboxView(me, onCount) {
  const list = h('div', { class: 'list' }, h('p', { class: 'muted pad' }, t.loading));
  loadInbox(me).then((items) => {
    onCount(items.length);
    list.replaceChildren(...(items.length ? items.map((item) => {
      const row = h('div', { class: 'row' });
      const yes = h('button', { class: 'primary' }, t.accept);
      const no = h('button', { class: 'ghost' }, t.decline);
      yes.addEventListener('click', () => busy(yes, t.sending, async () => {
        await accept(me, item);
        row.replaceChildren(avatar(item.actor, item.name),
          h('div', { class: 'grow' }, h('b', {}, displayName(item.actor, item.name)), h('div', { class: 'muted' }, t.accepted)),
          h('a', { href: '#/', class: 'button primary' }, t.seePosts));
      }));
      no.addEventListener('click', () => busy(no, t.sending, async () => { await decline(item); row.remove(); }));
      row.append(avatar(item.actor, item.name),
        h('div', { class: 'grow' },
          h('b', {}, displayName(item.actor, item.name)), ' ', t.wantsToFollow,
          h('div', { class: 'muted' }, '@', handle(item.actor), ' · ', timeAgo(item.published))),
        yes, no);
      return row;
    }) : [h('div', { class: 'empty' }, h('h3', {}, t.noRequestsTitle), h('p', { class: 'muted' }, t.noRequests, ' ', podLink(me.inbox, t.yourInbox)))]));
  }).catch((e) => list.replaceChildren(h('p', { class: 'error' }, e.message)));
  return h('section', { class: 'inbox' }, h('h2', {}, t.requestsTitle), list);
}

export function logView(me) {
  return h('section', { class: 'pod' },
    h('h2', {}, t.logTitle),
    h('p', { class: 'muted pad' }, t.logIntro, ' ', podLink(me.storage, me.storage)),
    h('div', { class: 'list' }, podLog.length
      ? podLog.map((e) => h('div', { class: 'row log' },
        h('code', { class: `m-${e.method}` }, e.method), h('span', { class: 'grow' }, podLink(e.url, e.url)), h('span', { class: 'muted' }, e.status)))
      : h('p', { class: 'muted pad' }, t.logEmpty)));
}

export function whoToFollow(me) {
  const list = h('div', { class: 'list' }, h('p', { class: 'muted' }, t.loading));
  const seen = new Set([me.webId, ...me.knows]);
  const rows = [];
  loadSuggestions(me.webId, ({ person, name, via }) => {
    if (seen.has(person)) return;
    seen.add(person);
    rows.push(h('div', { class: 'row' }, avatar(person, name),
      h('div', { class: 'grow' }, h('b', {}, displayName(person, name)), h('div', { class: 'muted' }, t.followedBy(displayName(via)))),
      followButton(me, person)));
    list.replaceChildren(...rows);
  }).then(() => rows.length || list.replaceChildren(h('p', { class: 'muted' }, t.noSuggestions)))
    .catch((e) => list.replaceChildren(h('p', { class: 'error' }, e.message)));

  const input = h('input', { placeholder: 'https://.../profile/card#me', 'aria-label': t.byWebId });
  const btn = h('button', { class: 'primary' }, t.follow);
  btn.addEventListener('click', () => busy(btn, t.sending, async () => {
    await follow(me, input.value.trim());
    input.value = '';
    btn.textContent = t.requested;
    setTimeout(() => { btn.textContent = t.follow; btn.disabled = false; }, 1500);
  }));
  return h('section', { class: 'who' },
    h('h2', {}, t.whoTitle), list,
    h('h3', {}, t.byWebId), h('div', { class: 'row' }, input, btn));
}
