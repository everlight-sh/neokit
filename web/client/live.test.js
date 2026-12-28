import { test, expect } from 'bun:test';
import { Window } from 'happy-dom';
import { start } from './runtime.js';
import {current,BUN} from '../tools/client.ts';

async function until(check){for(let i=0;i<200;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,2));}throw new Error('DOM update did not finish');}

test('data-web-live refreshes its element on change events, joins bursts and closes with the page',async()=>{
  const window=new Window({url:'https://app.test/notes',settings:{disableJavaScriptFileLoading:true,disableCSSFileLoading:true}});
  const sources=[];
  window.EventSource=class{constructor(url){this.url=url;this.readyState=1;this.listeners={};sources.push(this);}
    addEventListener(name,fn){this.listeners[name]=fn;}close(){this.closed=true;}
    change(id){this.listeners.change({data:'{}',lastEventId:`1.${id}`});}};
  for(const key of ['Error','SyntaxError','TypeError','RangeError'])if(!window[key])window[key]=globalThis[key];
  const names=['window','document','Element','HTMLFormElement','DOMParser','FormData','CustomEvent','location','EventSource','fetch'];
  const previous=new Map(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
  for(const name of names)if(name!=='fetch')Object.defineProperty(globalThis,name,{configurable:true,writable:true,value:name==='window'?window:window[name]});
  const page=items=>`<!doctype html><html><head><title>Notes</title></head><body><main id="web-page"><input id="draft"><ul id="notes" data-web-live="/live">${items}</ul><p id="count" data-web-live="/live">${items.length}</p></main></body></html>`;
  let served=page('<li>one</li>'),calls=0,release,status=200;
  globalThis.fetch=async()=>{calls++;const body=served;if(release)await new Promise(resolve=>{release=resolve;});return new Response(body,{status,headers:{'Content-Type':'text/html'}});};
  window.document.write(served);
  const dispose=start();
  try{
    // Two elements on one feed share a connection.
    expect(sources.map(source=>source.url)).toEqual(['https://app.test/live']);
    const list=window.document.getElementById('notes'),draft=window.document.getElementById('draft');draft.value='half-typed';
    served=page('<li>two</li><li>one</li>');sources[0].change(1);
    await until(()=>list.children.length===2);
    expect([list.isConnected,draft.isConnected,draft.value,calls]).toEqual([true,true,'half-typed',1]);
    expect(window.document.getElementById('count').textContent).toBe(String('<li>two</li><li>one</li>'.length));
    // Changes during a refresh lead to one more, which shows the last state.
    release=()=>{};sources[0].change(2);await until(()=>calls===2);
    served=page('<li>three</li>');for(let id=3;id<20;id++)sources[0].change(id);
    const go=release;release=undefined;go();
    await until(()=>list.textContent==='three');expect(calls).toBe(3);
    // A failed request keeps what is shown, and the next event tries again.
    status=500;sources[0].change(20);await until(()=>calls===4);await new Promise(resolve=>setTimeout(resolve,5));
    expect(list.textContent).toBe('three');
    status=200;served=page('<li>four</li>');sources[0].change(21);await until(()=>list.textContent==='four');
  }finally{
    dispose();expect(sources.every(source=>source.closed)).toBe(true);
    await window.happyDOM.abort();
    for(const [name,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];}
  }
});

test.skipIf(Bun.version!==BUN)('the bundled standard client matches its sources (bun tools/client.ts updates it)',()=>{
  expect([current('release'),current('dev')]).toEqual([true,true]);
});
