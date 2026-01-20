const API = '';

/* ---------- Utils ---------- */
const qs  = (s, r=document) => r.querySelector(s);
const qsa = (s, r=document) => [...r.querySelectorAll(s)];
const on  = (el, ev, fn, o) => el && el.addEventListener(ev, fn, o);
const esc = s => String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
const z2  = n => String(n).padStart(2,'0');
const fmt = d => { d=new Date(d); return `${d.getFullYear()}-${z2(d.getMonth()+1)}-${z2(d.getDate())} ${z2(d.getHours())}:${z2(d.getMinutes())}`; };

on(window,'pageshow',e=>{ if(e.persisted) location.reload(); });

/* ---------- HTTP ---------- */
const J = (m,p,b) => fetch(API+p,{method:m,credentials:'include',headers:{'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined}).then(r=>r.json());
const GET = p => J('GET',p), POST=(p,b)=>J('POST',p,b), PUT=(p,b)=>J('PUT',p,b);

/* ---------- Auth UI ---------- */
async function updateAuthUI(){
  const guest=qsa('[data-auth="guest"]'), user=qsa('[data-auth="user"]'), admin=qsa('[data-admin]'), me=qs('[data-me]');
  guest.forEach(x=>x.style.display=''); user.forEach(x=>x.style.display='none'); admin.forEach(x=>x.style.display='none'); if(me) me.textContent='';
  try{ const r=await GET('/api/me'); if(r.ok){ guest.forEach(x=>x.style.display='none'); user.forEach(x=>x.style.display=''); if(me) me.textContent=r.user.email||'';
  if(r.user.isAdmin) admin.forEach(x=>x.style.display=''); return true; } }catch{}
  return false;
}
function bindLogout(){ const b=qs('[data-logout]'); on(b,'click',async e=>{ e.preventDefault(); await POST('/api/logout',{}); await updateAuthUI(); location.replace('index.html'); }); }

/* ---------- Home: nowości / top ---------- */
async function loadHomeLatest(){ const list=qs('#home-latest'); if(!list) return;
  try{ const r=await GET('/api/books/latest?limit=3');
    list.innerHTML = r.ok && r.books.length ? r.books.map(b=>`<li>${esc(b.title)} — ${esc(b.author)}</li>`).join('') : '<li>Brak pozycji</li>';
  }catch{ list.innerHTML='<li>Nie udało się pobrać nowości</li>'; }
}
async function loadHomeTop(){ const tb=qs('#home-top'); if(!tb) return;
  try{ const r=await GET('/api/books/most-borrowed?limit=3');
    tb.innerHTML = r.ok && r.books.length ? r.books.map(b=>`<tr><td>${esc(b.title)}</td><td>${esc(b.author)}</td><td>${b.borrow_count}</td></tr>`).join('')
                                          : '<tr><td colspan="3" style="opacity:.7">Brak danych</td></tr>';
  }catch{ tb.innerHTML='<tr><td colspan="3" style="opacity:.7">Błąd wczytywania</td></tr>'; }
}

/* ---------- Katalog ---------- */
async function loadCatalog(){
  const t=qs('#catalog-table'); if(!t) return;
  let logged=false; try{ const me=await GET('/api/me'); logged=!!me.ok; }catch{}
  try{ const r=await GET('/api/books'); if(r.ok) renderCatalog(r.books,logged);}catch{}
}
function renderCatalog(books,logged){
  const tb=qs('#catalog-list'); if(!tb) return;
  tb.innerHTML = books.map(b=>`
    <tr data-book-id="${b.id}">
      <td>${esc(b.title)}</td><td>${esc(b.author)}</td>
      <td class="cell-availability">${b.available?'dostępna':'niedostępna'}</td>
      <td>${fmt(b.created_at)}</td>
      <td class="cell-actions">${ logged ? (b.available ? `<button class="btn" data-act="borrow" data-id="${b.id}">Wypożycz</button>` : '<span style="opacity:.7">—</span>') : '<span style="opacity:.7">—</span>' }</td>
    </tr>`).join('');
}

/* ---------- Profil: dane + hasło ---------- */
async function loadProfile(){
  const email=qs('#p-email'), created=qs('#p-created'); if(!email||!created) return;
  try{ const r=await GET('/api/profile'); if(!r.ok) throw 0; email.textContent=r.profile.email; created.textContent=fmt(r.profile.created_at); }
  catch{ location.href='logowanie.html'; }
}
function bindPasswordChange(){
  const f=qs('#password-form'); if(!f) return;
  on(f,'submit',async e=>{
    e.preventDefault();
    const body={ oldPassword:f.oldPassword?.value, newPassword:f.newPassword?.value, newPassword2:f.newPassword2?.value };
    const btn=f.querySelector('button[type="submit"]'); if(btn) btn.disabled=true;
    try{ const r=await PUT('/api/profile/password', body); alert(r.msg || (r.ok?'Hasło zmienione':'Błąd')); if(r.ok) location.replace('logowanie.html'); }
    catch{ alert('Błąd połączenia'); } finally{ if(btn) btn.disabled=false; }
  });
}

/* ---------- Moje wypożyczenia ---------- */
async function loadMyBorrows(){
  const t=qs('#my-borrows-table'); if(!t) return;
  try{
    const r=await GET('/api/my-borrows'); if(!r.ok) return;
    const tb=qs('#my-borrows-list');
    tb.innerHTML = r.borrows.map(b=>`
      <tr data-borrow-id="${b.borrow_id}">
        <td>${b.borrow_id}</td><td>${esc(b.title)}</td><td>${esc(b.author)}</td><td>${fmt(b.borrowed_at)}</td>
        <td>${ b.return_status==='pending' ? '<button class="btn btn-ghost" disabled>Oczekuje na akceptację</button>' : `<button class="btn" data-act="return" data-id="${b.borrow_id}">Zwróć</button>` }</td>
      </tr>`).join('');
  }catch{}
}

/* ---------- Propozycje (user) ---------- */
function bindBookForm(){
  const f=qs('#book-form'); if(!f) return;
  let busy=false;
  on(f,'submit',async e=>{
    e.preventDefault(); if(busy) return; busy=true;
    const body={ title:f.title?.value?.trim(), author:f.author?.value?.trim() };
    const btn=f.querySelector('button[type="submit"]'); if(btn) btn.disabled=true;
    try{ const r=await POST('/api/books', body); alert(r.msg || (r.ok?'Wysłano do akceptacji':'Błąd')); if(r.ok){ f.reset(); loadPendingBooks(); } }
    catch{ alert('Błąd połączenia'); } finally{ if(btn) btn.disabled=false; busy=false; }
  });
}

/* ---------- Pending (admin) ---------- */
async function loadPendingBooks(){
  const t=qs('#pending-table'); if(!t) return;
  try{
    const r=await GET('/api/books/pending'); if(!r.ok) return;
    const tb=qs('#pending-list');
    tb.innerHTML = r.books.length ? r.books.map(b=>`
      <tr data-id="${b.id}">
        <td>${b.id}</td><td>${esc(b.title)}</td><td>${esc(b.author)}</td><td>${esc(b.submitted_email||'—')}</td><td>${fmt(b.created_at)}</td>
        <td><button class="btn" data-act="approve">Akceptuj</button><button class="btn btn-danger" data-act="reject">Odrzuć</button></td>
      </tr>`).join('') : '<tr><td colspan="6" style="opacity:.7">Brak propozycji</td></tr>';
  }catch{}
}

/* ---------- Zwroty do akceptacji (admin) ---------- */
async function loadPendingReturns(){
  const t=qs('#returns-pending-table'); if(!t) return;
  try{
    const r=await GET('/api/returns/pending'); if(!r.ok) return;
    const tb=qs('#returns-pending-list');
    tb.innerHTML = r.returns.length ? r.returns.map(x=>`
      <tr data-borrow-id="${x.borrow_id}">
        <td>${x.borrow_id}</td><td>${esc(x.title)}</td><td>${esc(x.author)}</td><td>${esc(x.user_email)}</td>
        <td>${fmt(x.borrowed_at)}</td><td>${fmt(x.return_requested_at)}</td>
        <td class="cell-actions"><button class="btn" data-act="approve-return">Akceptuj</button><button class="btn btn-danger" data-act="reject-return">Odrzuć</button></td>
      </tr>`).join('') : '<tr><td colspan="7" style="opacity:.7">Brak zgłoszeń zwrotu</td></tr>';
  }catch{}
}

/* ---------- Admin: lista zaakceptowanych + usuwanie ---------- */
async function loadBooks(){
  const t=qs('#book-table'); if(!t) return;
  try{
    const r=await GET('/api/books'); if(!r.ok) return;
    const tb=qs('#book-list');
    tb.innerHTML = r.books.map(b=>`
      <tr data-id="${b.id}">
        <td>${b.id}</td><td>${esc(b.title)}</td><td>${esc(b.author)}</td>
        <td class="cell-availability">${b.available?'dostępna':'niedostępna'}</td>
        <td>${fmt(b.created_at)}</td>
        <td><button type="button" class="btn btn-danger" data-act="delete-book">Usuń</button></td>
      </tr>`).join('');
  }catch{}
}

/* ---------- Delegacja klików (1 listener dla całej strony) ---------- */
on(document,'click', async e=>{
  // borrow in catalog
  let btn = e.target.closest('button[data-act="borrow"]');
  if(btn){
    const tr=btn.closest('tr'), id=+btn.dataset.id, av=tr?.querySelector('.cell-availability'), act=tr?.querySelector('.cell-actions');
    btn.disabled=true;
    try{
      const r=await POST('/api/borrows',{bookId:id});
      if(r.ok){ if(av) av.textContent='niedostępna'; if(act) act.innerHTML='<span style="opacity:.7">—</span>'; loadMyBorrows(); }
      else if(r.msg && /token|zaloguj/i.test(r.msg)){ location.href='logowanie.html'; }
      else alert(r.msg || 'Nie udało się wypożyczyć');
    }catch{ alert('Błąd połączenia'); } finally{ btn.disabled=false; }
    return;
  }

  // return request in "my borrows"
  btn = e.target.closest('button[data-act="return"]');
  if(btn){
    btn.disabled=true;
    try{
      const r=await PUT(`/api/borrows/${btn.dataset.id}/return`);
      if(r.ok){ btn.textContent='Oczekuje na akceptację'; btn.classList.add('btn-ghost'); btn.disabled=true; loadPendingReturns && loadPendingReturns(); alert('Zwrot zgłoszony. Czeka na akceptację administratora.'); }
      else { alert(r.msg || 'Nie udało się zgłosić zwrotu'); btn.disabled=false; }
    }catch{ alert('Błąd połączenia'); btn.disabled=false; }
    return;
  }

  // admin: approve/reject pending books
  btn = e.target.closest('#pending-list button[data-act]');
  if(btn){
    const tr=btn.closest('tr'), id=tr?.dataset.id, url = btn.dataset.act==='approve'?`/api/books/${id}/approve`:`/api/books/${id}/reject`;
    btn.disabled=true;
    try{ const r=await PUT(url); if(r.ok){ tr.remove(); loadCatalog(); } else { alert(r.msg || 'Nie udało się wykonać operacji'); btn.disabled=false; } }
    catch{ alert('Błąd połączenia'); btn.disabled=false; }
    return;
  }

  // admin: approve/reject returns
  btn = e.target.closest('#returns-pending-list button[data-act]');
  if(btn){
    const tr=btn.closest('tr'), id=tr?.dataset.borrowId, url = btn.dataset.act==='approve-return'?`/api/returns/${id}/approve`:`/api/returns/${id}/reject`;
    btn.disabled=true;
    try{ const r=await PUT(url); if(r.ok){ tr.remove(); loadCatalog && loadCatalog(); } else { alert(r.msg || 'Operacja nie powiodła się'); btn.disabled=false; } }
    catch{ alert('Błąd połączenia'); btn.disabled=false; }
    return;
  }

  // admin: delete book
  btn = e.target.closest('#book-list button[data-act="delete-book"]');
  if(btn){
    const tr=btn.closest('tr'), id=tr?.dataset.id;
    if(!confirm('Na pewno usunąć tę książkę?')) return;
    btn.disabled=true;
    try{
      const r=await fetch(`/api/books/${id}`,{method:'DELETE',credentials:'include'}).then(x=>x.json());
      if(r.ok) tr.remove(); else { alert(r.msg || 'Nie udało się usunąć'); btn.disabled=false; }
    }catch{ alert('Błąd połączenia'); btn.disabled=false; }
    return;
  }
});

/* ---------- Rejestracja / Logowanie + walidacja ---------- */
(function bindRegister(){
  const f=qs('#register-form'); if(!f) return;
  on(f,'submit',async e=>{
    e.preventDefault();
    const body={ email:f.email?.value?.trim(), password:f.password?.value, password2:f.password2?.value };
    const btn=f.querySelector('button[type="submit"]'); if(btn) btn.disabled=true;
    try{ const r=await POST('/api/register', body); alert(r.msg || (r.ok?'Zarejestrowano':'Błąd rejestracji')); if(r.ok){ await updateAuthUI(); location.replace('index.html'); } }
    catch{ alert('Błąd połączenia z serwerem'); } finally{ if(btn) btn.disabled=false; }
  });
})();
(function bindLogin(){
  const f=qs('#login-form'); if(!f) return;
  on(f,'submit',async e=>{
    e.preventDefault();
    const body={ email:f.email?.value?.trim(), password:f.password?.value };
    const btn=f.querySelector('button[type="submit"]'); if(btn) btn.disabled=true;
    try{ const r=await POST('/api/login', body); alert(r.msg || (r.ok?'Zalogowano':'Błąd logowania')); if(r.ok){ await updateAuthUI(); location.replace('index.html'); } }
    catch{ alert('Błąd połączenia z serwerem'); } finally{ if(btn) btn.disabled=false; }
  });
})();
(function bindRegisterValidation(){ 
  const f=qs('#register-form'); if(!f) return;
  const email=qs('#r-email'), emailErr=qs('#r-email-error'), p1=qs('#r-password'), p2=qs('#r-password2'), pwErr=qs('#r-password-error');
  const show=(el,msg)=>{ if(!el) return; el.textContent=msg; el.style.display='block'; };
  const hide=(el)=>{ if(!el) return; el.textContent=''; el.style.display='none'; };
  on(f,'submit',e=>{
    let bad=false;
    if(email && !/.+@.+/.test(email.value)){ e.preventDefault(); show(emailErr,'Proszę podać poprawny adres e-mail zawierający @.'); bad=true; } else hide(emailErr);
    if(!bad && p1 && p2 && p1.value!==p2.value){ e.preventDefault(); show(pwErr,'Hasła się nie zgadzają.'); bad=true; } else if(!bad) hide(pwErr);
  });
  email && on(email,'input',()=>{ /.@./.test(email.value)?hide(emailErr):show(emailErr,'Adres e-mail musi zawierać @'); });
  const check=()=>{ if(!p1||!p2) return hide(pwErr); if(!p2.value) return hide(pwErr); p1.value!==p2.value?show(pwErr,'Hasła się nie zgadzają.'):hide(pwErr); };
  p1 && on(p1,'input',check); p2 && on(p2,'input',check);
})();

/* ---------- Boot ---------- */
document.addEventListener('DOMContentLoaded', async ()=>{
  await updateAuthUI(); bindLogout(); 

  // Profil
  loadProfile(); bindPasswordChange(); loadMyBorrows();

  // Propozycje + kolejki admina
  bindBookForm(); loadPendingBooks(); loadPendingReturns();

  // Admin – zaakceptowane
  loadBooks();

  // Katalog + home
  loadCatalog(); loadHomeLatest(); loadHomeTop();
});
