import { useEffect, useState } from 'react';
import { createClient } from './client';
export type StockMode='manual'|'integrated';
export type ManualStockValue={mode:'availability'|'count';status:'available'|'out'|'unknown';quantity:number|null;unit:string};
export type ManualStockItem=ManualStockValue&{inventoryId:string;name:string;brand?:string|null;packUnit?:string|null;packSize?:number|null;updatedAt:number|null;updatedBy:string|null};
export type ManualStockHistory={id:string;at:number;actorName:string|null;note:string|null;before:ManualStockValue|null;after:ManualStockValue};
let cached:{mode:StockMode;at:number}|null=null;
let pending:Promise<StockMode>|null=null;
export async function fetchStockMode():Promise<StockMode>{
 if(cached&&Date.now()-cached.at<5000)return cached.mode;
 if(pending)return pending;
 pending=(async()=>{const {data,error}=await createClient().rpc('inventory_stock_mode');if(error)throw new Error('Pengaturan stok gagal dimuat');if(data?.mode!=='manual'&&data?.mode!=='integrated')throw new Error('Mode stok tidak valid');cached={mode:data.mode,at:Date.now()};return data.mode as StockMode})().finally(()=>{pending=null});
 return pending;
}
/** Never perform automatic quantity/HPP writes if mode cannot be verified. Sales may continue independently. */
export async function shouldRunIntegratedStock():Promise<boolean>{try{return await fetchStockMode()==='integrated'}catch{return false}}
export function useManualStockMode(){
 const [state,setState]=useState<{mode:StockMode|null;error:string|null;loading:boolean}>({mode:cached?.mode??null,error:null,loading:!cached});
 useEffect(()=>{let active=true;const refresh=async()=>{try{const mode=await fetchStockMode();if(active)setState({mode,error:null,loading:false})}catch(e){if(active)setState({mode:null,error:e instanceof Error?e.message:'Pengaturan stok gagal dimuat',loading:false})}};void refresh();const timer=setInterval(()=>{if(document.visibilityState!=='hidden')void refresh()},10000);const onVisible=()=>{if(document.visibilityState==='visible')void refresh()};document.addEventListener('visibilitychange',onVisible);return()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',onVisible)}},[]);
 return state;
}
export async function fetchManualStock():Promise<{items:ManualStockItem[]}>{const {data,error}=await createClient().rpc('manual_stock_snapshot');if(error||!data||!Array.isArray(data.items))throw new Error('Data stok manual gagal dimuat');return data;}
export async function protectedStock(action:string,args:Record<string,unknown>){
 const token=typeof window==='undefined'?'':localStorage.getItem('yumi_session_token')?.trim();if(!token)throw new Error('Silakan login untuk memperbarui stok');
 const url=String(import.meta.env.VITE_SUPABASE_URL??'').replace(/\/+$/,'');const key=String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY??import.meta.env.VITE_SUPABASE_ANON_KEY??'');
 const response=await fetch(url+'/functions/v1/admin-protected-read',{method:'POST',headers:{'Content-Type':'application/json',apikey:key,Authorization:`Bearer ${token}`,'x-yumi-session-token':token},body:JSON.stringify({action,...args}),signal:AbortSignal.timeout(15000)});
 const body=(await response.json()) as {success?:boolean;data?:any;error?:{message?:string}};if(!response.ok||body?.success!==true)throw new Error(body?.error?.message??'Perubahan stok gagal disimpan');return body.data;
}
export async function saveManualStock(input:{inventoryId:string;mode:ManualStockValue['mode'];status:ManualStockValue['status'];quantity:number|null;unit:string;note?:string;expectedUpdatedAt?:number|null}){return protectedStock('manual_stock_save',{input});}
export async function fetchManualStockHistory(inventoryId:string):Promise<ManualStockHistory[]>{return protectedStock('manual_stock_history',{inventoryId});}
export async function createManualStockMaterial(name:string,unit:string){return protectedStock('manual_stock_create',{name,unit});}

/** Bahan yang dihitung kasir saat tutup shift, lengkap dengan catatan stok terakhir. */
export type ShiftOpnameMaterial=ManualStockValue&{inventoryId:string;name:string;brand?:string|null;group:'bar'|'kitchen'|null;updatedAt:number|null};
export type ShiftOpnameSubmitItem={inventoryId:string;name:string;mode:ManualStockValue['mode'];status:'available'|'out';quantity:number|null;previousQuantity:number|null;unit:string;flagged:boolean;note?:string};
export async function fetchShiftOpnameItems():Promise<ShiftOpnameMaterial[]>{const {data,error}=await createClient().rpc('shift_opname_items');if(error||!Array.isArray(data))throw new Error('Daftar bahan opname gagal dimuat');return data;}
export async function submitShiftOpname(items:ShiftOpnameSubmitItem[],shiftSourceId:string){return protectedStock('shift_opname_submit',{items,shiftSourceId}) as Promise<{saved:number;out:number;flagged:number}>;}
export async function recordShiftMenuCheck(items:{productId:string;name:string;available:boolean;previous:boolean}[],shiftSourceId:string){return protectedStock('shift_menu_check_record',{items,shiftSourceId}) as Promise<{total:number;out:number}>;}

/** Koreksi data bahan (nama, brand, satuan hitung, isi kemasan, sisa). Berlaku di semua app. */
export type MaterialPatch={inventoryId:string;name?:string;brand?:string;unit?:string;packUnit?:string;packSize?:number|null;quantity?:number};
export async function updateMaterial(input:MaterialPatch){return protectedStock('inventory_item_update',{input});}
export async function archiveMaterial(inventoryId:string,reason:string){return protectedStock('inventory_archive',{ids:[inventoryId],reason}) as Promise<{archived:number;locked:number}>;}
export async function restoreMaterial(inventoryId:string){return protectedStock('inventory_restore',{ids:[inventoryId]});}
export async function deleteMaterial(inventoryId:string){return protectedStock('inventory_delete',{inventoryId});}
export type ArchivedMaterial={id:string;name:string;sku:string;uses:number;reason:string|null;by:string|null};
export async function fetchArchivedMaterials():Promise<ArchivedMaterial[]>{const {data,error}=await createClient().rpc('inventory_cleanup_candidates');if(error||!Array.isArray(data?.archived))throw new Error('Arsip bahan gagal dimuat');return data.archived;}
export type StockRights={edit:boolean;remove:boolean};
let rightsCache:{token:string;value:Promise<StockRights>}|null=null;
export function fetchStockRights():Promise<StockRights>{
 const token=typeof localStorage==='undefined'?'':localStorage.getItem('yumi_session_token')??'';
 if(rightsCache?.token!==token){rightsCache={token,value:(protectedStock('inventory_edit_rights',{}) as Promise<StockRights>).catch(()=>{rightsCache=null;return {edit:false,remove:false};})};}
 return rightsCache!.value;
}
export type StockOption={value:string;count:number;builtin:boolean};
export type StockOptions={brands:StockOption[];units:StockOption[]};
export async function fetchStockOptions():Promise<StockOptions>{const {data,error}=await createClient().rpc('stock_options');if(error||!Array.isArray(data?.units))throw new Error('Daftar pilihan gagal dimuat');return data;}
export async function saveStockOption(kind:'brand'|'unit',from:string|null,to:string):Promise<StockOptions>{return protectedStock('stock_option_save',{kind,from,to});}
