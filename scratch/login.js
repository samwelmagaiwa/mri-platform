(async () => {
  const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const inputs = [...document.querySelectorAll('input')];
  set(inputs[0], 'mock'); set(inputs[1], 'mock');
  document.querySelector('button[type=submit]').click();
  await new Promise(r => setTimeout(r, 2500));
  const r = await fetch('/api/v1/auth/login', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({login:'mock',password:'mock'})});
  const j = await r.json();
  return JSON.stringify({hash: location.hash, loginBody: j, ls: Object.keys(localStorage), ss: Object.keys(sessionStorage)});
})()
