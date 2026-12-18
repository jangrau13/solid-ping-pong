import { handleIncomingRedirect } from '@inrupt/solid-client-authn-browser';
import { session, setupPod, createVideo, loadInbox, followers, onPodLog } from './solid.js';
import { loadFeed } from './feed.js';
import { h, setCopy, hue, avatar, displayName, timeAgo, podLink, busy, lazyVideo, loginView, followButton, inboxView, logView, whoToFollow } from './social-ui.js';
import { APPS, appDoc, docOf, handle, isPublicPost } from './rdf.js';
import './style.css';

setCopy({
  appName: 'ping-pong',
  loginTitle: 'Log in to ping-pong',
  loginSub: 'Watch videos from your friends, check your inbox and upload your own clips.',
  loginServer: 'Solid pod provider',
  loginButton: 'Continue with Solid',
  loginNote: 'Your videos stay in your own pod. ping-pong has no servers of its own.',
  openInPod: 'View in pod',
  follow: 'Follow',
  following: 'Following',
  requested: 'Requested',
  sending: '...',
  loading: 'Loading...',
  accept: 'Accept',
  decline: 'Decline',
  accepted: 'You\'re friends now',
  seePosts: 'Watch',
  wantsToFollow: 'requested to follow you.',
  requestsTitle: 'Follow requests',
  noRequestsTitle: 'No follow requests',
  noRequests: 'Requests from other people land in',
  yourInbox: 'your pod\'s inbox.',
  logTitle: 'Your pod',
  logIntro: 'Everything ping-pong uploaded since you logged in. Nothing is stored anywhere else:',
  logEmpty: 'No uploads yet.',
  whoTitle: 'Suggested accounts',
  followedBy: (n) => `Followed by ${n}`,
  noSuggestions: 'Follow someone to see suggested accounts.',
  byWebId: 'Find by WebID',
});

const root = document.getElementById('app');
let muted = true;

// Plays the visible video and restarts the text animation of the visible note.
const onScreen = new IntersectionObserver((entries) => entries.forEach((e) => {
  const slide = e.target;
  const video = slide.querySelector('video');
  if (e.isIntersecting) {
    slide.classList.remove('play');
    void slide.offsetWidth; // reflow, so the CSS animation starts again
    slide.classList.add('play');
    if (video) {
      video.muted = muted;
      video.play().catch(() => {});
    }
  } else {
    slide.classList.remove('play');
    video?.pause();
  }
}), { threshold: 0.6 });

function noteBody(row) {
  const words = (row.content || '').split(/\s+/).filter(Boolean);
  return h('div', { class: 'note', style: `--h:${hue(row.post)}` },
    h('p', {}, words.map((w, i) => h('span', { style: `--i:${i}` }, w, ' '))));
}

function slide(me, row) {
  const isVideo = row.type.endsWith('Video');
  const video = isVideo && row.url && lazyVideo(row.url, { loop: true, class: 'clip' });
  const icon = () => (muted ? '\u{1F507}' : '\u{1F50A}');
  const sound = h('button', { class: 'rail-btn sound', 'aria-label': 'Sound on or off' }, icon());
  sound.addEventListener('click', () => {
    muted = !muted;
    document.querySelectorAll('video.clip').forEach((v) => (v.muted = muted));
    document.querySelectorAll('.rail-btn.sound').forEach((b) => (b.textContent = icon()));
  });
  const follow = !me.knows.includes(row.author) && followButton(me, row.author);
  if (follow) {
    follow.classList.add('plus');
    follow.textContent = '+';
    follow.setAttribute('aria-label', 'Follow');
  }
  const el = h('section', { class: 'slide' },
    isVideo ? video : noteBody(row),
    h('div', { class: 'rail' },
      h('div', { class: 'who' }, avatar(row.author, row.name), follow),
      isVideo && sound,
      podLink(docOf(row.post), 'Pod')),
    h('div', { class: 'caption' },
      h('b', {}, '@' + handle(row.author)), h('span', { class: 'dim' }, ` · ${timeAgo(row.published)}`),
      row.via && !me.knows.includes(row.author) && row.author !== me.webId && h('div', { class: 'dim' }, `Followed by ${displayName(row.via)}`),
      isVideo && h('p', {}, row.caption || ''),
      h('div', { class: 'dim small' }, isPublicPost(row.post) ? 'Everyone' : 'Friends', isVideo ? '' : ' · from bird')));
  video?.addEventListener('click', () => (video.paused ? video.play() : video.pause()));
  // The file arrives after the slide became visible: start it then.
  video?.addEventListener('canplay', () => el.classList.contains('play') && video.paused && video.play().catch(() => {}));
  onScreen.observe(el);
  return el;
}

function feedView(me) {
  let tab = sessionStorage.getItem('tab') || 'forYou';
  const tabs = h('div', { class: 'top-tabs' });
  const feed = h('div', { class: 'feed' }, h('section', { class: 'slide center' }, h('p', {}, 'Loading...')));
  const items = new Map();
  let queued = false;
  const render = () => {
    queued = false;
    tabs.replaceChildren(...[['following', 'Following'], ['forYou', 'For You']].map(([id, label]) =>
      h('button', { class: id === tab ? 'active' : '', onclick: () => { tab = id; sessionStorage.setItem('tab', id); render(); } }, label)));
    const visible = [...items.values()].filter((p) => tab === 'forYou' || p.direct).sort((a, b) => b.time - a.time);
    if (visible.length) feed.replaceChildren(...visible.map((p) => p.el));
  };
  render();
  loadFeed(me.webId, (row) => {
    if (items.has(row.post)) return;
    const direct = row.author === me.webId || me.knows.includes(row.author);
    items.set(row.post, { time: new Date(row.published), direct, el: slide(me, row) });
    if (!queued) {
      queued = true;
      requestAnimationFrame(render);
    }
  }).then(() => {
    if (!items.size) {
      feed.replaceChildren(h('section', { class: 'slide center' },
        h('h2', {}, 'No videos yet'), h('p', { class: 'dim' }, 'Follow accounts to see their latest videos here.'),
        h('a', { href: '#/discover', class: 'button primary' }, 'Find accounts')));
    }
  }).catch((e) => feed.replaceChildren(h('section', { class: 'slide center' }, h('p', { class: 'error' }, e.message))));
  return h('div', { class: 'home' }, tabs, feed);
}

function uploadDialog(me, onPosted) {
  const file = h('input', { type: 'file', accept: 'video/*', 'aria-label': 'Video file' });
  const preview = h('video', { class: 'preview', controls: true, muted: true, hidden: true });
  const caption = h('input', { placeholder: 'Describe your video', maxlength: 150, 'aria-label': 'Caption' });
  const audience = h('select', { 'aria-label': 'Who can watch this video' },
    h('option', { value: 'public' }, 'Everyone'), h('option', { value: 'friends' }, 'Friends'));
  const post = h('button', { class: 'primary', disabled: true }, 'Post');
  const dialog = h('dialog', { class: 'upload' },
    h('h2', {}, 'Upload video'), h('p', { class: 'dim' }, 'Post a video to your pod'),
    h('label', { class: 'drop' }, 'Select video', file), preview,
    h('label', {}, 'Caption', caption),
    h('label', {}, 'Who can watch this video', audience),
    h('div', { class: 'buttons' }, h('button', { class: 'ghost', onclick: () => dialog.close() }, 'Discard'), post));
  file.addEventListener('change', () => {
    const f = file.files[0];
    post.disabled = !f;
    preview.hidden = !f;
    if (f) preview.src = URL.createObjectURL(f);
  });
  post.addEventListener('click', () => busy(post, 'Uploading...', async () => {
    await createVideo(me, file.files[0], caption.value.trim(), audience.value === 'public');
    dialog.close();
    onPosted();
  }));
  return dialog;
}

async function profileView(me) {
  const count = h('b', {}, '...');
  followers(me).then((list) => (count.textContent = list.length));
  return h('div', { class: 'page' },
    h('div', { class: 'profile' }, avatar(me.webId, me.name),
      h('h2', {}, '@' + handle(me.webId)),
      h('div', { class: 'counts' },
        h('div', {}, h('b', {}, me.knows.length), h('span', { class: 'dim' }, 'Following')),
        h('div', {}, count, h('span', { class: 'dim' }, 'Followers'))),
      h('div', { class: 'docs' }, [
        ['Profile', docOf(me.webId)],
        ['Public videos', appDoc(me.storage, APPS[1], true)], ['Friends videos', appDoc(me.storage, APPS[1], false)],
        ['Inbox', me.inbox], ['Followers', me.followersDoc],
      ].map(([label, url]) => podLink(url, label))),
      h('button', { class: 'ghost', onclick: () => session.logout().then(() => location.reload()) }, 'Log out')),
    logView(me));
}

async function start(webId) {
  root.replaceChildren(h('p', { class: 'loading' }, 'Loading...'));
  const me = await setupPod(webId);
  const view = h('div', { class: 'view' });
  const badge = h('span', { class: 'badge', hidden: true });
  const setBadge = (n) => { badge.textContent = n; badge.hidden = !n; };
  const route = () => location.hash.replace(/^#\/?/, '');
  const routes = {
    '': () => feedView(me),
    discover: () => h('div', { class: 'page' }, whoToFollow(me)),
    inbox: () => h('div', { class: 'page' }, inboxView(me, setBadge)),
    profile: () => profileView(me),
  };
  async function show() {
    view.replaceChildren(await (routes[route()] || routes[''])());
    nav.querySelectorAll('a[data-r]').forEach((a) => a.classList.toggle('active', a.dataset.r === route()));
  }
  const upload = uploadDialog(me, () => { location.hash = '#/'; show(); });
  const nav = h('nav', { class: 'bottom' },
    h('a', { href: '#/', 'data-r': '', onclick: () => route() === '' && show() }, 'Home'),
    h('a', { href: '#/discover', 'data-r': 'discover' }, 'Discover'),
    h('button', { class: 'create', onclick: () => upload.showModal(), 'aria-label': 'Upload' }, '+'),
    h('a', { href: '#/inbox', 'data-r': 'inbox' }, 'Inbox', badge),
    h('a', { href: '#/profile', 'data-r': 'profile' }, 'Profile'));
  root.replaceChildren(view, nav, upload);
  window.addEventListener('hashchange', show);
  onPodLog(() => route() === 'profile' && show());
  loadInbox(me).then((items) => setBadge(items.length)).catch(() => {});
  show();
}

handleIncomingRedirect({ restorePreviousSession: true })
  .then(() => (session.info.isLoggedIn ? start(session.info.webId) : root.replaceChildren(loginView())))
  .catch((e) => root.replaceChildren(h('p', { class: 'error' }, e.message)));
