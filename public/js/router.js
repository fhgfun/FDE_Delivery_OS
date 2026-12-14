import { getState, subscribe } from './store.js';

const routes = new Map();
let outlet = null;
let activeCleanup = null;
let started = false;
let lastPath = null;

export function register(path, view) {
  routes.set(path, view);
}

export function getPath() {
  const hash = window.location.hash.replace(/^#/, '');
  return hash || '/';
}

export function navigate(path) {
  if (getPath() === path) {
    render();
    return;
  }
  window.location.hash = path;
}

function render() {
  if (!outlet) return;
  const path = getPath();
  let view = routes.get(path);
  let params = {};
  if (!view && path.startsWith('/stage/')) {
    view = routes.get('/stage/:id');
    params = { id: path.split('/')[2] };
  }
  if (!view) {
    view = routes.get('/');
  }

  if (typeof activeCleanup === 'function') {
    activeCleanup();
    activeCleanup = null;
  }

  outlet.innerHTML = '';
  const state = getState();
  outlet.innerHTML = view.render(state, params);
  if (typeof view.mount === 'function') {
    activeCleanup = view.mount(outlet, state, params) || null;
  }
  document.title = `${view.title || '工作台'} · FDE Delivery OS`;

  document.querySelectorAll('[data-nav]').forEach((el) => {
    const target = el.dataset.nav;
    const active = target === path || (target === '/' && path === '/');
    el.classList.toggle('is-active', active);
  });

  document.dispatchEvent(new CustomEvent('routechange', { detail: { path } }));
  if (path !== lastPath) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    lastPath = path;
  }
}

export function start(el) {
  outlet = el;
  if (!started) {
    started = true;
    window.addEventListener('hashchange', render);
    subscribe(() => render());
  }
  render();
}

export function rerender() {
  render();
}
