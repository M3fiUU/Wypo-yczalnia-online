require('dotenv').config();
const express = require('express');
const path = require('path');
const cookie = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret';

const pool = mysql.createPool({
  host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASS,
  database: process.env.DB_NAME, port: process.env.DB_PORT || 3306, waitForConnections: true,
  connectionLimit: 10, namedPlaceholders: true
});

//helpers
const ok = (res, data = {}) => res.json({ ok: true, ...data });
const fail = (res, code, msg) => res.status(code).json({ ok: false, msg });

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const sql = async (q, params = {}) => (await pool.query(q, params))[0];

const withTx = async (fn) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit(); conn.release(); return result;
  } catch (e) { await conn.rollback(); conn.release(); throw e; }
};

const setAuthCookie = (res, payload) => {
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: false, path: '/' });
};
const clearAuthCookie = (res) => res.clearCookie('token', { path: '/' });

const getUser = (req) => {
  const t = req.cookies?.token; if (!t) return null;
  try { return jwt.verify(t, JWT_SECRET); } catch { return null; }
};
const requireAuth = (req, res, next) => {
  const u = getUser(req); if (!u) return fail(res, 401, 'Zaloguj się'); req.user = u; next();
};
const requireAdmin = (req, res, next) => {
  if (!req.user?.isAdmin) return fail(res, 403, 'Wymagane uprawnienia admina'); next();
};

// --- app setup -------------------------------------------------------------
app.use(express.json());
app.use(cookie());

// no-store dla HTML (po wylogowaniu cofanie nie pokaże chronionych treści)
app.use((req, res, next) => {
  if (req.path.endsWith('.html') || req.path === '/') {
    res.set('Cache-Control', 'no-store'); res.set('Pragma', 'no-cache');
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

// --- AUTH ------------------------------------------------------------------
app.post('/api/register', wrap(async (req, res) => {
  const { email, password, password2 } = req.body || {};
  if (!email || !password || password !== password2 || password.length < 6)
    return fail(res, 400, 'Walidacja nie przeszła');

  const exists = await sql('SELECT id FROM users WHERE email=:email LIMIT 1', { email });
  if (exists.length) return fail(res, 409, 'E-mail zajęty');

  const hash = await bcrypt.hash(password, 10);
  const r = await sql('INSERT INTO users (email, password_hash) VALUES (:email,:hash)', { email, hash });

  // jedyny admin opcjonalnie z .env
  let isAdmin = false;
  if (process.env.ADMIN_EMAIL && email === process.env.ADMIN_EMAIL) {
    await sql('UPDATE users SET is_admin=1 WHERE id=:id', { id: r.insertId });
    await sql('UPDATE users SET is_admin=0 WHERE id<>:id', { id: r.insertId });
    isAdmin = true;
  }
  setAuthCookie(res, { uid: r.insertId, email, isAdmin });
  ok(res, { msg: 'Zarejestrowano' });
}));

app.post('/api/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return fail(res, 400, 'Podaj e-mail i hasło');
  const rows = await sql('SELECT id,password_hash,is_admin FROM users WHERE email=:email LIMIT 1', { email });
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash)))
    return fail(res, 401, 'Błędny e-mail lub hasło');
  setAuthCookie(res, { uid: u.id, email, isAdmin: !!u.is_admin });
  ok(res, { msg: 'Zalogowano' });
}));

app.post('/api/logout', (req, res) => { clearAuthCookie(res); ok(res, { msg: 'Wylogowano' }); });
app.get('/api/me', (req, res) => {
  const u = getUser(req); if (!u) return fail(res, 401, 'Brak sesji');
  ok(res, { user: { email: u.email, isAdmin: !!u.isAdmin, id: u.uid } });
});

// --- PROFILE ---------------------------------------------------------------
app.get('/api/profile', requireAuth, wrap(async (req, res) => {
  const rows = await sql('SELECT email, created_at FROM users WHERE id=:id', { id: req.user.uid });
  if (!rows.length) return fail(res, 404, 'Nie znaleziono');
  ok(res, { profile: rows[0] });
}));

app.put('/api/profile/password', requireAuth, wrap(async (req, res) => {
  const { oldPassword, newPassword, newPassword2 } = req.body || {};
  if (!oldPassword || !newPassword || newPassword !== newPassword2 || newPassword.length < 6)
    return fail(res, 400, 'Walidacja nie przeszła');

  const rows = await sql('SELECT password_hash FROM users WHERE id=:id', { id: req.user.uid });
  if (!rows.length || !(await bcrypt.compare(oldPassword, rows[0].password_hash)))
    return fail(res, 401, 'Błędne aktualne hasło');

  const hash = await bcrypt.hash(newPassword, 10);
  await sql('UPDATE users SET password_hash=:hash WHERE id=:id', { hash, id: req.user.uid });
  clearAuthCookie(res);
  ok(res, { msg: 'Hasło zmienione. Zaloguj się ponownie.' });
}));

// --- BOOKS (catalog + moderation) -----------------------------------------
app.get('/api/books', wrap(async (req, res) => {
  const books = await sql(
    `SELECT id,title,author,available,created_at
     FROM books WHERE status='approved' ORDER BY created_at DESC`
  );
  ok(res, { books });
}));

app.get('/api/books/latest', wrap(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '3', 10) || 3, 20);
  const books = await sql(
    `SELECT id,title,author,created_at
     FROM books WHERE status='approved' ORDER BY created_at DESC LIMIT :limit`, { limit }
  );
  ok(res, { books });
}));

app.get('/api/books/most-borrowed', wrap(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '3', 10) || 3, 20);
  const books = await sql(
    `SELECT b.id,b.title,b.author,COUNT(br.id) AS borrow_count
     FROM books b LEFT JOIN borrows br ON br.book_id=b.id
     WHERE b.status='approved'
     GROUP BY b.id
     ORDER BY borrow_count DESC, b.created_at DESC
     LIMIT :limit`, { limit }
  );
  ok(res, { books });
}));

// user proposes book -> pending
app.post('/api/books', requireAuth, wrap(async (req, res) => {
  const { title, author } = req.body || {};
  if (!title || !author) return fail(res, 400, 'Podaj tytuł i autora');
  await sql(
    `INSERT INTO books (title,author,status,available,submitted_by)
     VALUES (:title,:author,'pending',1,:uid)`,
    { title: title.trim(), author: author.trim(), uid: req.user.uid }
  );
  ok(res, { msg: 'Wysłano do akceptacji' });
}));

// admin: pending list + decision
app.get('/api/books/pending', requireAuth, requireAdmin, wrap(async (req, res) => {
  const books = await sql(
    `SELECT b.id,b.title,b.author,b.created_at,u.email AS submitted_email
     FROM books b LEFT JOIN users u ON u.id=b.submitted_by
     WHERE b.status='pending' ORDER BY b.created_at ASC`
  );
  ok(res, { books });
}));

app.put('/api/books/:id/approve', requireAuth, requireAdmin, wrap(async (req, res) => {
  const { id } = req.params;
  await sql(`UPDATE books SET status='approved' WHERE id=:id AND status='pending'`, { id });
  ok(res, { msg: 'Zaakceptowano książkę' });
}));
app.put('/api/books/:id/reject', requireAuth, requireAdmin, wrap(async (req, res) => {
  const { id } = req.params;
  await sql(`UPDATE books SET status='rejected' WHERE id=:id AND status='pending'`, { id });
  ok(res, { msg: 'Odrzucono książkę' });
}));

// --- BORROWS / RETURNS -----------------------------------------------------
app.post('/api/borrows', requireAuth, wrap(async (req, res) => {
  const bookId = Number(req.body?.bookId);
  if (!bookId) return fail(res, 400, 'Brak bookId');

  await withTx(async (conn) => {
    const [upd] = await conn.query(
      `UPDATE books SET available=0
       WHERE id=? AND available=1 AND status='approved'`, [bookId]
    );
    if (!upd.affectedRows) throw { status: 409, msg: 'Książka jest już niedostępna' };
    await conn.query(`INSERT INTO borrows (user_id, book_id) VALUES (?,?)`, [req.user.uid, bookId]);
  }).catch(e => { if (e.status) throw e; else throw new Error(e); });

  ok(res, { msg: 'Wypożyczono książkę' });
}));

app.get('/api/my-borrows', requireAuth, wrap(async (req, res) => {
  const borrows = await sql(
    `SELECT br.id AS borrow_id, br.borrowed_at, br.return_status, br.return_requested_at,
            b.id AS book_id, b.title, b.author
     FROM borrows br JOIN books b ON b.id=br.book_id
     WHERE br.user_id=:uid AND br.returned_at IS NULL
     ORDER BY br.borrowed_at DESC`, { uid: req.user.uid }
  );
  ok(res, { borrows });
}));

app.put('/api/borrows/:id/return', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await sql(
    `UPDATE borrows SET return_status='pending', return_requested_at=NOW()
     WHERE id=:id AND user_id=:uid AND returned_at IS NULL
       AND (return_status IS NULL OR return_status='rejected')`,
    { id, uid: req.user.uid }
  );
  ok(res, { msg: 'Zgłoszono zwrot – oczekuje na akceptację' });
}));

app.get('/api/returns/pending', requireAuth, requireAdmin, wrap(async (req, res) => {
  const rows = await sql(
    `SELECT br.id AS borrow_id, b.title, b.author, u.email AS user_email,
            br.borrowed_at, br.return_requested_at
     FROM borrows br
     JOIN books b ON b.id=br.book_id
     JOIN users u ON u.id=br.user_id
     WHERE br.return_status='pending'
     ORDER BY br.return_requested_at ASC`
  );
  ok(res, { returns: rows });
}));

app.put('/api/returns/:id/approve', requireAuth, requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await withTx(async (conn) => {
    const [[row]] = await conn.query(`SELECT book_id FROM borrows WHERE id=? FOR UPDATE`, [id]);
    if (!row) throw { status: 404, msg: 'Nie znaleziono wypożyczenia' };
    await conn.query(
      `UPDATE borrows SET return_status='approved', return_decided_at=NOW(), returned_at=NOW()
       WHERE id=? AND return_status='pending'`, [id]
    );
    await conn.query(`UPDATE books SET available=1 WHERE id=?`, [row.book_id]);
  }).catch(e => { if (e.status) throw e; else throw new Error(e); });
  ok(res, { msg: 'Zwrot zaakceptowany' });
}));

app.put('/api/returns/:id/reject', requireAuth, requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await sql(
    `UPDATE borrows SET return_status='rejected', return_decided_at=NOW()
     WHERE id=:id AND return_status='pending'`, { id }
  );
  ok(res, { msg: 'Zwrot odrzucony' });
}));

// --- errors ----------------------------------------------------------------
app.use((err, _req, res, _next) => {
  if (err?.status) return fail(res, err.status, err.msg);
  console.error(err);
  fail(res, 500, 'Wewnętrzny błąd serwera');
});
// USUWANIE KSIĄŻKI (admin)
app.delete('/api/books/:id', requireAuth, requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);

  // 1) czy jest aktywnie wypożyczona?
  const [[a]] = await pool.query(
    `SELECT COUNT(*) AS c FROM borrows WHERE book_id=? AND returned_at IS NULL`, [id]
  );
  if (a.c > 0) return fail(res, 409, 'Nie można usunąć: książka jest aktualnie wypożyczona');

  // 3) usuń
  const [del] = await pool.query(`DELETE FROM books WHERE id=?`, [id]);
  if (!del.affectedRows) return fail(res, 404, 'Nie znaleziono książki');
  ok(res, { msg: 'Usunięto książkę' });
}));

app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
