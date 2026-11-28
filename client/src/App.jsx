import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, Navigate } from 'react-router-dom';

const api = async (path, options={}) => {
  const res = await fetch(`/api${path}`, { ...options, headers: { 'Content-Type':'application/json', Authorization:`Bearer ${sessionStorage.getItem('google_id_token')||''}`, ...options.headers } });
  if (!res.ok) throw new Error((await res.json().catch(()=>({}))).error || `Request failed (${res.status})`);
  return res.status===204 ? null : res.json();
};

function Login({ onLogin }) {
  const [error,setError] = useState('');
  useEffect(() => {
    const id = 'google-identity-script';
    if (!document.getElementById(id)) {
      const script=document.createElement('script'); script.id=id; script.src='https://accounts.google.com/gsi/client'; script.async=true; script.defer=true;
      script.onload=render; document.head.appendChild(script);
    } else if (window.google) render();
  },[]);
  function render() {
    if (!import.meta.env.VITE_GOOGLE_CLIENT_ID) return setError('Set VITE_GOOGLE_CLIENT_ID before using Google Sign-In');
    window.google.accounts.id.initialize({ client_id:import.meta.env.VITE_GOOGLE_CLIENT_ID, callback:async ({credential})=>{
      try { sessionStorage.setItem('google_id_token',credential); const me=await api('/me'); onLogin(me); } catch(e){ setError(e.message); }
    }});
    window.google.accounts.id.renderButton(document.getElementById('google-signin'),{theme:'outline',size:'large',width:280});
  }
  return <main className="login"><section><h1>Shop Management</h1><p>Sign in with an authorized Google account.</p><div id="google-signin"/><p className="error">{error}</p></section></main>;
}

function Shell({ user, onLogout }) {
  return <div className="app"><aside><h2>Shop</h2><nav>{['Products','Stocks','Sales','Purchase','Billing'].map(p=><NavLink key={p} to={`/${p.toLower==='purchase'?'purchases':p.toLower()}`}>{p}</NavLink>)}</nav><button className="logout" onClick={onLogout}>Sign out</button></aside><main><header><div><b>{user.name||user.email}</b><small>{user.role}</small></div></header><Routes><Route path="/" element={<Navigate to="/products"/>}/><Route path="/products" element={<Products user={user}/>}/><Route path="/stocks" element={<Stocks/>}/><Route path="/sales" element={<Sales user={user}/>}/><Route path="/purchases" element={<Purchases user={user}/>}/><Route path="/billing" element={<Billing/>}/></Routes></main></div>;
}

function Page({title,children}) { return <section className="page"><h1>{title}</h1>{children}</section>; }

function Products({user}) {
  const [rows,setRows]=useState([]); const [search,setSearch]=useState(''); const [error,setError]=useState('');
  const load=()=>api(`/products?search=${encodeURIComponent(search)}`).then(setRows).catch(e=>setError(e.message));
  useEffect(load,[search]);
  const editable=user.role==='owner'||user.role==='admin';
  return <Page title="Products"><div className="toolbar"><input placeholder="Search products" value={search} onChange={e=>setSearch(e.target.value)}/>{editable&&<button onClick={async()=>{const name=prompt('Product name');if(!name)return;await api('/products',{method:'POST',body:JSON.stringify({name,use:prompt('Use')||'',brand_name:prompt('Brand')||'',unit_type:prompt('Unit type (KG/PCS/Ltr...)')||'PCS',stock_available:0,purchase_price:0,mrp:0,selling_price:0})}).then(load).catch(e=>setError(e.message));}}>Add product</button>}</div>{error&&<p className="error">{error}</p>}<Table rows={rows} columns={[['id','Product ID'],['name','Name'],['use','Use'],['brand_name','Brand'],['unit_type','Unit'],['stock_available','Stock'],['purchase_price','Purchase'],['mrp','MRP'],['selling_price','Selling'],['comments','Comments'],['extra1','Extra 1'],['extra2','Extra 2'],['extra3','Extra 3']]}/></Page>;
}
function Stocks(){const [rows,setRows]=useState([]);useEffect(()=>api('/products').then(setRows),[]);return <Page title="Stocks"><Table rows={rows} columns={[['id','Product ID'],['name','Name'],['use','Use'],['brand_name','Brand'],['unit_type','Unit'],['stock_available','Stock Available']]}/></Page>}
function Sales({user}){const [rows,setRows]=useState([]);const [from,setFrom]=useState(new Date().toISOString().slice(0,10));const [to,setTo]=useState(from);useEffect(()=>api(`/sales?from=${from}&to=${to}`).then(setRows),[from,to]);return <Page title="Sales"><div className="toolbar"><label>From <input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To <input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></div><Table rows={rows} columns={[['id','S.No'],['product_id','Product ID'],['product_name','Name'],['sale_date','Date'],['quantity','Qty'],['discount_percent','Discount %'],['total_price','Total'],['comments','Comments'],['extra1','Extra 1'],['extra2','Extra 2'],['extra3','Extra 3']]}/></Page>}
function Purchases({user}){const [rows,setRows]=useState([]);const [from,setFrom]=useState(new Date().toISOString().slice(0,10));const [to,setTo]=useState(from);useEffect(()=>api(`/purchases?from=${from}&to=${to}`).then(setRows),[from,to]);return <Page title="Purchases"><div className="toolbar"><label>From <input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To <input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></div><Table rows={rows} columns={[['id','S.No'],['product_id','Product ID'],['product_name','Name'],['use','Use'],['brand_name','Brand'],['unit_type','Unit'],['purchase_qty','Qty'],['unit_purchase_price','Unit Price'],['total_purchase_price','Total'],['purchase_date','Date'],['comments','Comments'],['extra1','Extra 1'],['extra2','Extra 2'],['extra3','Extra 3']]}/></Page>}
function Billing(){const [products,setProducts]=useState([]);const [product,setProduct]=useState('');const [qty,setQty]=useState(1);const [discount,setDiscount]=useState(0);useEffect(()=>api('/products').then(setProducts),[]);const p=products.find(x=>String(x.id)==product);const total=p?Number(qty)*p.selling_price*(1-Number(discount)/100):0;return <Page title="Billing"><div className="billing"><select value={product} onChange={e=>setProduct(e.target.value)}><option value="">Select product</option>{products.map(x=><option key={x.id} value={x.id}>{x.name} — {x.brand_name}</option>)}</select><label>Quantity<input type="number" min="1" value={qty} onChange={e=>setQty(e.target.value)}/></label><label>Discount %<input type="number" min="0" max="100" value={discount} onChange={e=>setDiscount(e.target.value)}/></label><dl><dt>Brand</dt><dd>{p?.brand_name||'-'}</dd><dt>Unit</dt><dd>{p?.unit_type||'-'}</dd><dt>Unit selling price</dt><dd>{p?.selling_price||0}</dd><dt>Total</dt><dd>₹{total.toFixed(2)}</dd></dl></div></Page>}

function Table({rows,columns}){return <div className="table-wrap"><table><thead><tr>{columns.map(([key,label])=><th key={key}>{label}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={row.id||i}>{columns.map(([key])=><td key={key}>{row[key]??''}</td>)}</tr>)}</tbody></table>{!rows.length&&<p className="empty">No records found</p>}</div>}

export default function App(){const [user,setUser]=useState(null);useEffect(()=>{if(sessionStorage.getItem('google_id_token'))api('/me').then(setUser).catch(()=>sessionStorage.removeItem('google_id_token'));},[]);if(!user)return <Login onLogin={setUser}/>;return <Shell user={user} onLogout={()=>{sessionStorage.clear();setUser(null)}}/>}
