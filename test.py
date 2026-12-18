from check import *
from PIL import Image
from io import BytesIO
def gif():
 out=BytesIO()
 a=[Image.new('RGB',(120,80),c) for c in ['#ff0000','#00ff00','#0000ff']]
 a[0].save(out,'GIF',append_images=a[1:],save_all=True,duration=[100,120,150],loop=0)
 return {'name':'sample.gif','mimeType':'image/gif','buffer':out.getvalue()}
def test(p):
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.set_default_timeout(9000)
 ev=p.evaluate
 def wait(condition):
  for _ in range(240):
   if ev(condition):return
   p.wait_for_timeout(50)
  raise RuntimeError(condition)
 def click(a):
  el=p.locator('[data-do="'+a+'"]').first
  el.click()
  wait('!busy')
 def yes():click('ok')
 def commands():return ev('writes.map(x=>x[3])')
 def reset():ev('writes=[]')
 def sim(k):
  if ev('!!board'):click('connect')
  ev('sim',k);click('connect')
  if k!='bad':assert ev('!!board'),ev('$("message").textContent')
 def assertClean():
  assert not errors,errors
  assert not ev("Array.from(document.querySelectorAll('svg')).some(e=>e.textContent.includes('undefined'))"),ev("Array.from(document.querySelectorAll('svg')).filter(e=>e.textContent.includes('undefined')).map(e=>e.parentElement.outerHTML)")
 assertClean()
 assert not commands()
 assert not commands() and ev('board.screen.n===4096 && board.title==="USB"')
 click('swatch:2');p.fill('#hex','#FF0000');p.press('#hex','Enter')
 assert ev("s.palette[2]==='#FF0000'")
 click('add');click('left');click('remove');click('dir:1')
 click('start');p.wait_for_timeout(300);click('stop')
 rows=ev('writes')
 assert commands()[:2]==[24,19] and commands()[3:5]==[2,240]
 assert rows[2][2]==128 and rows[2][11]==5 and rows[2][16:18]==[170,85],rows[2]
 assert commands()[5:7]==[24,35] and rows[6][10]==9 and commands()[16:18]==[2,240]
 rows=rows[18:]
 assert len(rows)>=10 and len(rows)%10==0,len(rows)
 for i in range(0,len(rows),10):
  assert rows[i][2:4]==[4,32] and rows[i+9][2:4]==[4,2] and rows[i][10]==8,rows[i]
 print('PASS one saved per-key frame followed by volatile frames',len(rows)//10)
 reset();click('mode:builtin');p.select_option('#builtin','11');click('applyLight')
 assert commands()[:2]==[24,19] and commands()[3:]==[2,240],commands()
 assert ev('writes[2][2]===11')
 print('PASS onboard effect with no screen/clock command')
 reset();click('tab:Display');p.set_input_files('#file',gif());wait('artStored')
 assert ev('frames.map(f=>[f.ms,f.pixels[0],f.pixels[1]])')==[[100,0,248],[120,224,7],[150,31,0]]
 assert not commands()
 p.reload();wait('artStored')
 assert ev('art.file.name==="sample.gif" && frames.length===3 && s.builtin===11 && s.mode==="builtin"')
 assert not commands()
 click('tab:Display');click('sync');click('cancel');assert not commands()
 click('upload');click('cancel');assert not commands()
 click('upload');yes();rows=ev('writes')
 assert len(rows)==28 and rows[1][2:5]==[4,114,1] and rows[1][10]==25 and rows[-1][2:4]==[4,2],str(rows[:3])
 assert all(a[1]==4096 for a in rows[2:-1])
 print('PASS GIF decode, local persistence, cancel, USB screen upload')
 reset();click('tab:Lighting');click('mode:paint');click('fill');click('applyLight')
 assert commands()[0:2]==[24,19] and commands()[5:7]==[24,35] and len(commands())==18,commands()
 assert ev('art.file.name==="sample.gif"')
 reset();ev('refuse=19');click('applyLight');assert commands()==[24,19],commands();ev('refuse=0')
 print('PASS per-key table and rejected command stop')
 sim('rf');assert ev('board.wireless&&!board.supportsLive')
 reset();click('applyLight');assert ev('writes[0][2]===5&&writes[1][2]===20&&writes[21][4]===20&&writes[21][3]===16')
 click('mode:live');assert p.locator('[data-do="start"]').is_disabled()
 click('tab:Display');assert p.locator('[data-do="upload"]').is_disabled()
 print('PASS receiver framing, checksum, lighting and capability gates')
 sim('new');assert ev('board.aa&&board.screen.n===4104')
 reset();click('upload');yes()
 assert ev('writes.length===25&&writes.every((v,i)=>v[2]===170&&v[3]===80&&v[4]===i&&v[6]===25&&v[8]===80&&v[9]===6)')
 reset();click('tab:Lighting');click('start');p.wait_for_timeout(250);click('stop')
 assert ev('writes[0][3]===35 && writes[0][10]===16 && writes.length>6 && writes.slice(1).every(a=>a[3]===50)&&writes[6][8]===1')
 click('freeze');yes()
 assert ev('writes.at(-1)[3]===35')
 print('PASS AA USB streaming, screen and freeze')
 click('tab:Macros');click('newMacro');yes();click('record');p.keyboard.press('Control+c');p.keyboard.press('Escape')
 assert ev('s.macros[0].steps[0].mods===1')
 click('toMap');p.select_option('#assignment','m0');reset();click('applyKeys');yes()
 assert ev('writes.some(a=>a[3]===37)&&writes.some(a=>a[3]===34)')
 click('layer:fn');p.select_option('#assignment','a226');click('applyKeys');yes()
 print('PASS macro recorder and FN remap')
 click('tab:Settings');reset();click('applySettings');yes();assert commands()==[17,33]
 click('profiles');click('new');p.fill('#prompt','Daytime');yes();click('profiles');click('choose:0')
 assert ev('profiles.length===2&&current===0')
 sim('rfAA');click('tab:Lighting');click('mode:live');click('start');p.wait_for_timeout(170);click('stop')
 assert 60 in commands()
 sim('bad');assert not ev('!!board') and not commands()
 assertClean();print('PASS settings, profiles, compatible AA receiver, unknown descriptor rejection')
with sync_playwright() as w:
 b,p=open_app(w,init=Path('fake.js').read_text())
 try:test(p)
 except:
  print('status',p.evaluate('[$("message").innerText,$("tools").innerText,$("dialog").innerText,document.body.scrollHeight]'));raise
 finally:b.close()
