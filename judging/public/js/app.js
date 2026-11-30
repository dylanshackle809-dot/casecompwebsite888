// Entry point: a tiny path router that loads the judge app, the admin app or the winners page.

const routes = [
  [/^\/winners\/?$/, () => import('./winners.js')],
  [/^\/admin(\/.*)?$/, () => import('./admin/shell.js')],
];
const judgeApp = () => import('./judge/views.js');

let current = null;
let first = true;

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  route();
}

async function route() {
  const path = location.pathname;
  const hit = routes.find(([re]) => re.test(path));
  let mod;
  try {
    mod = await (hit ? hit[1] : judgeApp)();
  } catch (e) {
    document.getElementById('app').innerHTML =
      '<main class="login"><div class="login-card"><h1>Can’t load the app</h1><p class="lead">Check your connection and reload the page.</p></div></main>';
    return;
  }
  if (current && current !== mod && current.unmount) current.unmount();
  current = mod;
  const focus = !first;
  first = false;
  await mod.mount(document.getElementById('app'), {
    path,
    search: new URLSearchParams(location.search),
    navigate,
    focus,
  });
}

window.addEventListener('popstate', route);

// Same-origin links navigate inside the app instead of reloading the page.
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download') || a.dataset.native != null) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.preventDefault();
  if (url.pathname + url.search === location.pathname + location.search) return;
  navigate(url.pathname + url.search);
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

route();
