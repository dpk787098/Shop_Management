import { google } from 'googleapis';

function account() {
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON) return null;
  try {
    const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    return google.auth.fromJSON(credentials);
  } catch (error) {
    throw new Error(`Invalid GOOGLE_SERVICE_ACCOUNT_JSON: ${error.message}`);
  }
}

export async function syncSheet(sheetName, rows, columns) {
  const sheetId = process.env.GOOGLE_SHEET_ID;
  const auth = account();
  if (!sheetId || !auth) throw new Error('Google Sheets is not configured');
  auth.scopes = ['https://www.googleapis.com/auth/spreadsheets'];
  const sheets = google.sheets({ version: 'v4', auth });
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${sheetName}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [columns, ...rows] }
  });
}

export async function syncAll(db) {
  await syncSheet('Products', db.prepare('SELECT * FROM products ORDER BY id').all().map(r => [r.id,r.name,r.use,r.brand_name,r.unit_type,r.stock_available,r.purchase_price,r.mrp,r.selling_price,r.comments||'',r.extra1||'',r.extra2||'',r.extra3||'',r.updated_at]), ['Product ID','Product Name','Use','Brand Name','Unit Type','Stocks Available','Unit Purchase Price','MRP','Unit Selling Price','Comments','Extra1','Extra2','Extra3','Updated At']);
  await syncSheet('Sales', db.prepare(`SELECT s.id,s.product_id,p.name,p.use,p.brand_name,p.unit_type,s.quantity,s.discount_percent,s.total_price,s.sale_date,s.comments,s.extra1,s.extra2,s.extra3 FROM sales s JOIN products p ON p.id=s.product_id ORDER BY s.sale_date,s.id`).all().map(r => [r.id,r.product_id,r.name,r.use,r.brand_name,r.unit_type,r.quantity,r.discount_percent,r.total_price,r.sale_date,r.comments||'',r.extra1||'',r.extra2||'',r.extra3||'']), ['S.No','Product ID','Product Name','Use','Brand Name','Unit Type','Quantity','Discount %','Total','Sales Date','Comments','Extra1','Extra2','Extra3']);
  await syncSheet('Purchases', db.prepare(`SELECT p.id,p.product_id,pr.name,pr.use,pr.brand_name,pr.unit_type,p.purchase_qty,p.unit_purchase_price,p.total_purchase_price,p.supplier_name,p.purchase_date,p.comments,p.extra1,p.extra2,p.extra3 FROM purchases p JOIN products pr ON pr.id=p.product_id ORDER BY p.purchase_date,p.id`).all().map(r => [r.id,r.product_id,r.name,r.use,r.brand_name,r.unit_type,r.purchase_qty,r.unit_purchase_price,r.total_purchase_price,r.supplier_name||'',r.purchase_date,r.comments||'',r.extra1||'',r.extra2||'',r.extra3||'']), ['S.No','Product ID','Product Name','Use','Brand Name','Unit Type','Purchase Qty','Unit Purchase Price','Total Purchase Price','Supplier Name','Purchase Date','Comments','Extra1','Extra2','Extra3']);
}
