import os
from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
def open_app(w,width=1280,height=900,init=None):
 b=w.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 p=b.new_page(viewport={'width':width,'height':height})
 root=Path('src').resolve()
 def resources(r):
  name=r.request.url.split('/')[-1] or 'index.html'
  f=root/name
  if f.is_file():r.fulfill(path=f)
  else:r.abort()
 p.route('http://localhost:4300/**',resources)
 p.on('pageerror',lambda e:print('ERROR',e,e.stack,flush=True))
 p.on('console',lambda msg:print(msg.type,msg.text[:250]) if msg.type in ['warning','error'] else None)
 if init:p.add_init_script(init)
 p.goto('http://localhost:4300/')
 p.wait_for_timeout(450)
 return b,p
if __name__=='__main__':
 with sync_playwright() as w:
  b,p=open_app(w,*(map(int,sys.argv[1:3])))
  print(p.evaluate('''()=>({hid:!!navigator.hid, decode:!!window.ImageDecoder, length:keys.length, missing:document.querySelectorAll('svg').length,full:document.body.scrollHeight})'''))
  p.screenshot(path='shot.png',full_page=True)
  b.close()
