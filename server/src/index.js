import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import './migrate.js';
import { db } from './database.js';

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '1mb' }));

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

async function googleUser(req, res, next) {
  try {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    const ticket = await googleClient.verifyIdToken({ idToken: token, audience: process.env.GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    let user = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(payload.sub);
    if (!user) {
      const count = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
      if (count > 0) return res.status(403).json({ error: 'Account is not authorized' });
      db.prepare("INSERT INTO users (google_sub,email,name,role) VALUES (?,?,?, 'owner')").run(payload.sub, payload.email, payload.name);
      user = db.prepare('SELECT * FROM users WHERE google_sub = ?').get(payload.sub);
    }
    if (!user.active) return res.status(403).json({ error: 'Account is disabled' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid Google token' });
  }
}

const allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Insufficient permissions' });

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.post('/api/auth/google', googleUser, (req, res) => {
  const token = jwt.sign({ sub: req.user.id, google_sub: req.user.google_sub }, process.env.JWT_SECRET, { expiresIn: '8h' });
  res.json({ token, user: { id: req.user.id, email: req.user.email, name: req.user.name, role: req.user.role } });
});
app.get('/api/me', googleUser, (req, res) => res.json({ id: req.user.id, email: req.user.email, name: req.user.name, role: req.user.role }));

app.get('/api/products', googleUser, (req, res) => {
  const { search = '', sort = 'id', direction = 'asc' } = req.query;
  const allowed = new Set(['id','name','use','brand_name','unit_type','stock_available','purchase_price','mrp','selling_price']);
  const column = allowed.has(String(sort)) ? String(sort) : 'id';
  const order = String(direction).toLower === 'desc' ? 'DESC' : 'ASC';
  const rows = db.prepare(`SELECT * FROM products WHERE name LIKE ? OR brand_name LIKE ? OR use LIKE ? OR CAST(id AS TEXT) LIKE ? ORDER BY ${column} ${order}`).all(`%${search}%`,`%${search}%`,`%${search}%`,`%${search}%`);
  res.json(rows);
});

app.post('/api/products', googleUser, allow('owner','admin'), (req, res) => {
  const p = req.body;
  const required = ['name','use','brand_name','unit_type','stock_available','purchase_price','mrp','selling_price'];
  if (required.some(k => p[k] === undefined || p[k] === null || p[k] === '')) return res.status(400).json({ error: 'Missing required fields' });
  const id = db.prepare('SELECT COALESCE(MAX(id),0)+1 AS id FROM products').get().id;
  db.prepare(`INSERT INTO products (id,name,use,brand_name,unit_type,stock_available,purchase_price,mrp,selling_price,comments,extra1,extra2,extra3) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,p.name,p.use,p.brand_name,p.unit_type,p.stock_available,p.purchase_price,p.mrp,p.selling_price,p.comments||null,p.extra1||null,p.extra2||null,p.extra3||null);
  res.status(201).json(db.prepare('SELECT * FROM products WHERE id=?').get(id));
});

app.patch('/api/products/:id', googleUser, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const editable = req.user.role === 'owner' || req.user.role === 'admin'
    ? ['name','use','brand_name','unit_type','stock_available','purchase_price','mrp','selling_price','comments','extra1','extra2','extra3']
    : ['comments','extra1','extra2','extra3'];
  const fields = Object.keys(req.body).filter(k => editable.includes(k));
  if (!fields.length) return res.status(403).json({ error: 'No editable fields provided' });
  const set = fields.map(k => `${k}=?`).join(',') + ',updated_at=CURRENT_TIMESTAMP';
  db.prepare(`UPDATE products SET ${set} WHERE id=?`).run(...fields.map(k => req.body[k]), req.params.id);
  res.json(db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id));
});

app.delete('/api/products/:id', googleUser, allow('owner','admin'), (req, res) => {
  db.prepare('DELETE FROM products WHERE id=?').run(req.params.id);
  res.status(204).end();
});

app.get('/api/sales', googleUser, (req, res) => {
  const { from, to } = req.query;
  const today = new Date().toISOString().slice(0,10);
  const rows = db.prepare(`SELECT s.*, p.name AS product_name,p.use,p.brand_name,p.unit_type,p.stock_available FROM sales s JOIN products p ON p.id=s.product_id WHERE s.sale_date>=? AND s.sale_date<=? ORDER BY s.sale_date DESC,s.id DESC`).all(from||today,to||today);
  res.json(rows);
});

app.post('/api/sales', googleUser, allow('owner','admin'), (req, res) => {
  const { product_id, quantity, discount_percent=0, sale_date, comments,extra1,extra2,extra3 } = req.body;
  const product = db.prepare('SELECT * FROM products WHERE id=?').get(product_id);
  if (!product) return res.status(400).json({ error: 'Invalid product' });
  if (!Number.isFinite(Number(quantity)) || Number(quantity)<=0) return res.status(400).json({ error: 'Quantity must be positive' });
  if (Number(quantity)>product.stock_available) return res.status(400).json({ error: 'Insufficient stock' });
  const total = Number(quantity)*product.selling_price*(1-Number(discount_percent)/100);
  const saleDate = sale_date || new Date().toISOString().slice(0,10);
  const tx = db.transaction(() => {
    const result = db.prepare(`INSERT INTO sales(product_id,quantity,discount_percent,total_price,sale_date,comments,extra1,extra2,extra3,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(product_id,quantity,discount_percent,total,saleDate,comments||null,extra1||null,extra2||null,extra3||null,req.user.id);
    db.prepare('UPDATE products SET stock_available=stock_available-? WHERE id=?').run(quantity,product_id);
    return result.lastInsertRowid;
  });
  res.status(201).json(db.prepare('SELECT * FROM sales WHERE id=?').get(tx()));
});

app.delete('/api/sales/:id', googleUser, allow('owner','admin'), (req, res) => {
  const sale = db.prepare('SELECT * FROM sales WHERE id=?').get(req.params.id);
  if (!sale) return res.status(404).json({ error: 'Sale not found' });
  db.transaction(() => { db.prepare('UPDATE products SET stock_available=stock_available+? WHERE id=?').run(sale.quantity,sale.product_id); db.prepare('DELETE FROM sales WHERE id=?').run(sale.id); })();
  res.status(204).end();
});

app.get('/api/purchases', googleUser, (req, res) => {
  const { from,to,product_name,brand_name,supplier_name } = req.query;
  const today = new Date().toISOString().slice(0,10);
  const rows = db.prepare(`SELECT p.*, pr.name AS product_name,pr.use,pr.brand_name,pr.unit_type FROM purchases p JOIN products pr ON pr.id=p.product_id WHERE p.purchase_date>=? AND p.purchase_date<=? AND (?='' OR pr.name LIKE ?) AND (?='' OR pr.brand_name LIKE ?) AND (?='' OR p.supplier_name LIKE ?) ORDER BY p.purchase_date DESC,p.id DESC`).all(from||today,to||today,product_name||'',product_name?`%${product_name}%`:'',brand_name||'',brand_name?`%${brand_name}%`:'',supplier_name||'',supplier_name?`%${supplier_name}%`:'');
  res.json(rows);
});

app.post('/api/purchases', googleUser, allow('owner','admin'), (req, res) => {
  const { product_id,purchase_qty,unit_purchase_price,purchase_date,supplier_name,comments,extra1,extra2,extra3 } = req.body;
  const product = db.prepare('SELECT * FROM products WHERE id=?').get(product_id);
  if (!product) return res.status(400).json({ error: 'Invalid product' });
  if (!Number.isFinite(Number(purchase_qty)) || Number(purchase_qty)<0) return res.status(400).json({ error: 'Purchase quantity is invalid' });
  const total = Number(purchase_qty)*Number(unit_purchase_price);
  const tx = db.transaction(() => {
    const result = db.prepare(`INSERT INTO purchases(product_id,purchase_qty,unit_purchase_price,total_purchase_price,supplier_name,purchase_date,comments,extra1,extra2,extra3,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(product_id,purchase_qty,unit_purchase_price,total,supplier_name||null,purchase_date||new Date().toISOString().slice(0,10),comments||null,extra1||null,extra2||null,extra3||null,req.user.id);
    db.prepare('UPDATE products SET stock_available=stock_available+? WHERE id=?').run(purchase_qty,product_id);
    return result.lastInsertRowid;
  });
  res.status(201).json(db.prepare('SELECT * FROM purchases WHERE id=?').get(tx()));
});

app.delete('/api/purchases/:id', googleUser, allow('owner','admin'), (req, res) => {
  const purchase = db.prepare('SELECT * FROM purchases WHERE id=?').get(req.params.id);
  if (!purchase) return res.status(404).json({ error: 'Purchase not found' });
  if (db.prepare('SELECT stock_available FROM products WHERE id=?').get(purchase.product_id).stock_available < purchase.purchase_qty) return res.status(400).json({ error: 'Cannot delete purchase: stock is insufficient' });
  db.transaction(() => { db.prepare('UPDATE products SET stock_available=stock_available-? WHERE id=?').run(purchase.purchase_qty,purchase.product_id); db.prepare('DELETE FROM purchases WHERE id=?').run(purchase.id); })();
  res.status(204).end();
});

app.use((err,_req,res,_next) => { console.error(err); res.status(500).json({ error:'Internal server error' }); });
const port = Number(process.env.PORT || 3001);
app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
