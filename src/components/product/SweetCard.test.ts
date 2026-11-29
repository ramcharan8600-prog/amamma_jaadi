// @vitest-environment jsdom
import {act,createElement,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {getProductById} from '@/data/products';
import {invalidateStock} from '@/hooks/useStock';
import {useCartStore} from '@/store/cart';
import SweetCard, {perPieceBadge} from './SweetCard';
vi.mock('next/image',()=>({default:({alt,src}:{alt:string;src:string})=>createElement('img',{alt,src})}));
vi.mock('next/link',()=>({default:({children,href}:{children:ReactNode;href:string})=>createElement('a',{href},children)}));
it.each(['sweet-bobbatlu', 'sweet-kova-bobbatlu'].flatMap(productId => [0, 15, 25].map(count => ({ productId, count }))))('shows $productId preparation according to stock $count and selected box size',async ({ productId, count })=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({stock:{[productId]:count}})));
  invalidateStock();
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(SweetCard,{product:getProductById(productId)!})));
    // The smallest box (16 pcs) is pre-selected.
    const smallest=getProductById(productId)!.quantityOptions![0];
    expect(host.textContent?.includes('2 days for preparation')).toBe(count<smallest);
    expect(host.textContent?.includes('Freshly made and in stock')).toBe(count>=smallest);
    expect(host.querySelector('button')?.disabled).toBe(false);
    expect(host.textContent).not.toContain('1 day for preparation');
    const select=host.querySelector('select')!;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(select,'50');
      select.dispatchEvent(new Event('change',{bubbles:true}));
    });
    expect(host.textContent).toContain('2 days for preparation');
    expect(host.querySelector('button')?.disabled).toBe(false);
  }finally{
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();invalidateStock();
  }
});
async function renderAssorted(stock: Record<string, number>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({stock})));
  invalidateStock();
  useCartStore.getState().clearCart();
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  await act(async()=>root.render(createElement(SweetCard,{product:getProductById('sweet-assorted-box')!})));
  const cleanup=async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();invalidateStock();useCartStore.getState().clearCart();};
  return {host,cleanup};
}

it('offers the Special Edition Assorted Box as a single 20-piece, $60 box with bold bullet lines and both gift-box photos',async()=>{
  const {host,cleanup}=await renderAssorted({});
  try{
    expect(host.querySelector('h3')?.textContent).toBe('Assorted Box — Malpuri & Malai Khaja');
    expect(host.querySelector('span.-rotate-45')?.textContent).toBe('Special Edition');
    // Contents choices first (owner, 2026-11-29), then the one 20-piece size.
    expect(Array.from(host.querySelectorAll('option')).map(o=>o.textContent)).toEqual([
      '10:10 Assorted: 10 Malpuri + 10 Malai Khaja', '20 pcs Guntur Malpuri', '20 pcs Nellore Malai Khaja', '20 pcs — $60.00']);
    expect(host.textContent).toContain('Choose contents');
    expect(host.textContent).toContain('Same price for every option.');
    expect(Array.from(host.querySelectorAll('strong')).map(s=>s.textContent))
      .toEqual(['your 10:10 sweet cravings', '10 Guntur Malpuri + 10 Nellore Malai Khaja', '20 Guntur Malpuri', '20 Nellore Malai Khaja']);
    const lines=Array.from(host.querySelectorAll('p span.block')).map(s=>s.textContent);
    expect(lines).toEqual(['Made for your 10:10 sweet cravings. Choose your 20 pieces:', '• 10 Guntur Malpuri + 10 Nellore Malai Khaja',
      '• or 20 Guntur Malpuri', '• or 20 Nellore Malai Khaja', 'Shipping throughout the USA.']);
    expect(host.querySelector('p.line-clamp-2')).toBeNull();
    expect(host.textContent).not.toContain('**');
    expect(Array.from(host.querySelectorAll('img')).map(img=>img.getAttribute('src'))).toEqual([
      '/images/web/texas-limited-gift-box-closed.webp',
      '/images/web/texas-limited-gift-box-open.webp',
    ]);
    expect(host.textContent).toContain('Gift Box');
    expect(host.textContent).not.toContain('/pc');
    expect(host.querySelector('button')?.disabled).toBe(false);
  }finally{await cleanup();}
});

it('adds the 10:10 box with the chosen contents, the classic 10 + 10 first',async()=>{
  const {host,cleanup}=await renderAssorted({});
  try{
    const add=()=>host.querySelector('button')!;
    await act(async()=>add().click());
    const contents=host.querySelector('select')!;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(contents,'20 pcs Guntur Malpuri');
      contents.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await act(async()=>add().click());
    expect(useCartStore.getState().items.map(i=>[i.selectedVariant,i.quantity,i.selectedTier,i.lineTotal])).toEqual([
      ['10:10 Assorted: 10 Malpuri + 10 Malai Khaja',1,20,60],
      ['20 pcs Guntur Malpuri',1,20,60],
    ]);
  }finally{await cleanup();}
});

it('shows the Assorted Box out of stock when its box count is 0',async()=>{
  const {host,cleanup}=await renderAssorted({'sweet-assorted-box':0});
  try{
    expect(host.querySelector('button')?.textContent).toContain('Out of Stock');
    expect(host.querySelector('button')?.disabled).toBe(true);
  }finally{await cleanup();}
});

it('limits Assorted Boxes in the cart to the box count',async()=>{
  const {host,cleanup}=await renderAssorted({'sweet-assorted-box':2});
  try{
    expect(host.textContent).toContain('Only 2 boxes left');
    const add=()=>host.querySelector('button')!;
    await act(async()=>add().click());
    await act(async()=>add().click());
    expect(useCartStore.getState().items).toEqual([expect.objectContaining({productId:'sweet-assorted-box',quantity:2,selectedTier:20,lineTotal:120})]);
    expect(add().disabled).toBe(true);
    expect(add().textContent).toContain('All available boxes in cart');
  }finally{await cleanup();}
});

it('offers Bobbatlu in 16/25/50 packs with the bigger packs discounted and the regular price struck through',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({stock:{'sweet-bobbatlu':0}})));
  invalidateStock();
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(SweetCard,{product:getProductById('sweet-bobbatlu')!})));
    // Bulk tiers show the regular price struck through, never "(was ...)".
    const strike = (text: string) => Array.from(text, ch => ch + '\u0336').join('');
    expect(Array.from(host.querySelectorAll('option')).map(o=>o.textContent)).toEqual([
      '16 pcs — $48.00', `25 pcs — $70.00  ${strike('$75.00')}`, `50 pcs — $135.00  ${strike('$150.00')}`,
    ]);
    expect(host.textContent).not.toContain('was');
    expect(Array.from(host.querySelectorAll('option')).map(o=>o.getAttribute('aria-label'))).toEqual([
      null, '25 pcs, $70.00, regular price $75.00', '50 pcs, $135.00, regular price $150.00',
    ]);
    expect(host.querySelector('s')).toBeNull();
    const select=host.querySelector('select')!;
    for (const [tier, price, regular] of [['25','$70.00','$75.00'],['50','$135.00','$150.00']]) {
      await act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(select,tier);
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
      expect(host.textContent).toContain(`${price}${regular}for ${tier} pieces`);
      expect(host.querySelector('s')?.textContent).toBe(regular);
    }
  }finally{
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();invalidateStock();
  }
});

it('shows the Assorted Bobbatlu Box as a single $49.99 box with bold contents and no per-piece badge',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({stock:{}})));
  invalidateStock();
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(SweetCard,{product:getProductById('sweet-assorted-bobbatlu-box')!})));
    expect(host.querySelector('h3')?.textContent).toBe('Assorted Bobbatlu Box — Bobbatlu & Kova Bobbatlu');
    expect(Array.from(host.querySelectorAll('option')).map(o=>o.textContent)).toEqual(['16 pcs — $49.99']);
    expect(Array.from(host.querySelectorAll('strong')).map(s=>s.textContent)).toEqual(['8:8 Bobbatlu cravings','Ghee','8 Bobbatlu','8 Kova Bobbatlu']);
    expect(host.textContent).toContain('Made fresh to order — please allow 2 days for preparation.');
    expect(host.textContent).not.toContain('/pc');
    expect(host.querySelector('s')).toBeNull();
    expect(host.querySelector('button')?.disabled).toBe(false);
  }finally{
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();invalidateStock();
  }
});

it.each(['sweet-bobbatlu','sweet-kova-bobbatlu'])('puts a bold Ghee at the start of the %s description so the two-line card shows it',async(productId)=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({stock:{}})));
  invalidateStock();
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(SweetCard,{product:getProductById(productId)!})));
    const description=host.querySelector('p.line-clamp-2')!;
    expect(description.textContent?.startsWith('Made with pure Ghee — ')).toBe(true);
    expect(description.querySelector('strong')?.textContent).toBe('Ghee');
  }finally{
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();invalidateStock();
  }
});

it.each([[0,'Out of Stock',true],[2,'Only 2 boxes left',false]])('limits the Assorted Bobbatlu Box to its box count %i',async(count,text,disabled)=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({stock:{'sweet-assorted-bobbatlu-box':count}})));
  invalidateStock();
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(SweetCard,{product:getProductById('sweet-assorted-bobbatlu-box')!})));
    await act(async()=>{});
    expect(host.textContent).toContain(text);
    expect(host.querySelector('button')?.disabled).toBe(disabled);
  }finally{
    await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();invalidateStock();
  }
});

it('says "From" on the per-piece badge only when a pack costs more per piece', () => {
  expect(perPieceBadge(getProductById('sweet-malpuri')!)).toBe('From $2.50/pc');
  expect(perPieceBadge(getProductById('sweet-malai-khaja')!)).toBe('From $2.50/pc');
  expect(perPieceBadge(getProductById('sweet-kova')!)).toBe('$2.25/pc');
  expect(perPieceBadge(getProductById('sweet-bobbatlu')!)).toBe('$3.00/pc');
  expect(perPieceBadge(getProductById('sweet-kova-bobbatlu')!)).toBe('$3.00/pc');
});
