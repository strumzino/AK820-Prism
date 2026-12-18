from check import *
from time import monotonic
with sync_playwright() as w:
 b,p=open_app(w,1280,900,Path('fake.js').read_text())
 errors=[]
 p.on('pageerror', lambda e:errors.append(str(e)))
 E=p.evaluate
 def wait(what):
  t=monotonic()
  while monotonic()-t<9:
   if E(what):return
   p.wait_for_timeout(40)
  raise AssertionError(what)
 def click(name):
  p.locator('[data-do="'+name+'"]').first.click()
  wait('!busy')
 try:
  E("delete s.vibrance;storeLocal();")
  p.reload();wait('s.vibrance===100')
  wait('!!board && !busy')
  assert E('effects.map(effect=>onboardEffect({...s,effect}).builtin)')==[16,17,12,15,4,7]
  assert E('[0,1,2,3,4,5].map(dir=>{const b=lightPacket(onboardEffect({...s,dir}));return [b[0],b[11]]})')==[[16,0],[16,1],[10,3],[10,2],[18,0],[18,1]]
  assert E('onboardEffect({...s,light:0}).builtin===0')
  assert E('Array.from(lightPacket(onboardEffect({...s,palette:["#112233","#112233"],light:1,speed:100})).slice(0,11))')==[16,17,34,51,0,0,0,0,0,1,5]
  E('refuse=19')
  click('start')
  assert E('!live && writes.length===2 && $("message").textContent.includes("rejected")')
  E('refuse=0; writes=[]')
  p.locator('#saveOnStart').uncheck()
  print('PASS onboard mappings and save rejection prevents streaming',flush=True)
  E("""() => {
    const d=board.control;
    window.busyHeaders=1; window.busyCommits=1; window.richLog=[];
    const send=d.sendFeatureReport.bind(d);
    d.sendFeatureReport=async(id,arr)=>{
      richLog.push(Array.from(arr));await send(id,arr);
      if(arr[0]===4 && arr[1]===32){d.status=busyHeaders-- > 0 ? 255:1;d.reads=0;}
      if(arr[0]===4 && arr[1]===2){d.status=busyCommits-- > 0 ? 255:1;d.reads=0;}
    }
    d.receiveFeatureReport=async()=>{
      const r=d.prev.slice();
      r[3]=d.reads++===0?0:d.status;
      return new DataView(r.buffer);
    }
  }""")
  click('start');wait('board.liveCount>=2')
  assert E('board.liveDrops===1 && !!live')
  click('stop')
  assert E('richLog[0][1]===32&&richLog[1][1]===32&&richLog[2][52]===119')
  assert E('richLog.every((v,i)=>i===0||((i-1)%10===0?v[1]===32:(i-1)%10===9?v[1]===2:true))')
  print('PASS header recheck without premature payload and recovery from FF on commit',flush=True)
  E('busyCommits=2; richLog=[]')
  click('start');wait('board.liveCount>=2')
  assert E('board.indexedLive && board.slowLive && richLog[21][0]===0 && richLog[21][4]===1')
  wait('!board.slowLive && board.liveCount>=31')
  assert E('board.indexedLive && board.liveDrops===2')
  click('stop')
  print('PASS indexed fallback, slower transfers and return to normal pacing',flush=True)
  E('busyHeaders=50;richLog=[]')
  click('start');wait('!live && $("message").textContent.includes("missed frames")')
  assert E('richLog.length===14 && richLog.every(v=>v[0]===4&&v[1]===32)&&board.liveCount===0')
  print('PASS permanent start failure bounded, no data sent',flush=True)
  E('busyHeaders=0;busyCommits=50;richLog=[]')
  click('start');wait('!live && $("message").textContent.includes("commit / 04 02 00 FF")')
  assert E('richLog.length===70 && board.liveCount===0')
  print('PASS permanent commit failure is visible and bounded',flush=True)
  p.reload();wait('!!board && !busy')
  assert not p.locator('#saveOnStart').is_checked()
  E('s.palette=["#8040FF","#8040FF"];s.light=100;render()')
  assert E("ledFrame(colours(s,0),100)[1].join()==='56,12,255'&&ledFrame(colours(s,0),0)[1].join()==='128,64,255'")
  click('start');wait('board.liveCount>1');click('stop')
  assert E('writes[1].slice(2,6).join()==="1,56,12,255"')
  E('writes=[]')
  click('freeze');click('ok')
  assert E("writes[7].slice(6,10).join()==='1,56,12,255' && s.paint[1]==='#8040FF'")
  E('writes=[]');click('applyLight')
  assert E("writes[7].slice(6,10).join()==='1,56,12,255'")
  E("""()=>{let el=$('vibrance');el.value=0;el.dispatchEvent(new Event('input',{bubbles:true}));writes=[]}""")
  click('applyLight')
  assert E("writes[7].slice(6,10).join()==='1,128,64,255'")
  p.reload();wait("s.vibrance===0 && s.mode==='paint'")
  click('mode:live')
  assert not p.locator('#saveOnStart').is_checked()
  E('writes=[]');click('start');wait('board.liveCount>1');click('stop')
  assert E('writes[0][3]===32 && writes.filter((_,i)=>i%10===0).every(row=>row[3]===32)')
  p.locator('#saveOnStart').check()
  E('writes=[];refuse=35');click('start')
  assert E('!live && writes.length===7 && writes[6][3]===35 && $("message").textContent.includes("rejected")')
  print('PASS explicit per-key save survives Live restart and missing table confirmation prevents streaming')
  assert not errors,errors
  print('PASS old profile migration, live/save colour parity, no double correction, raw output at 0%, persistence')
 finally:b.close()
