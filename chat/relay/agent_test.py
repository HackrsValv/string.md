"""Run next to a local Worker at port 8899. Uses only synthetic messages."""
import json
import os
import subprocess
import urllib.request as http
from urllib.error import HTTPError
from playwright.sync_api import sync_playwright

url='http://127.0.0.1:8899'
fixture=subprocess.Popen(['node','fixture.mjs'],stdout=subprocess.PIPE,text=True)
relay=fixture.stdout.readline().strip()

def request(action,token,body=None,status=200,method=None):
    req=http.Request(base+action, json.dumps(body).encode() if body is not None else None,
                     {'Authorization':'Bearer '+token,'Content-Type':'application/json'},method=method)
    try:
        res=http.urlopen(req,timeout=12)
    except HTTPError as error:
        res=error
    payload=res.read()
    assert res.status==status,(action,res.status,payload[:120])
    return json.loads(payload)

try:
 with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    a=browser.new_page()
    b=browser.new_page()
    for page in [a,b]:
        page.set_default_timeout(6000)
        page.on('pageerror',lambda e: print('Page error',e))
    a.goto(url)
    a.fill('[name=name]','saint')
    a.fill('[name=title]','Test room')
    a.fill('#relay',relay)
    a.click('#go')
    a.click('#invite')
    b.goto(a.inner_text('#code'))
    b.fill('[name=name]','lempa')
    b.click('#go')
    b.wait_for_selector('#send')
    a.fill('textarea','Never share my draft')
    a.once('dialog',lambda dialog:dialog.accept())
    a.click('#agent')
    a.wait_for_function("document.querySelector('#agent-link').textContent.includes('#')")
    link,secret=a.inner_text('#agent-link').split('#')
    base=url+'/api/v1/'+link.split('/')[-1]+'/'
    for _ in range(2):
        doc=http.urlopen(link).read().decode()
        assert base+'presence' in doc and secret not in doc
    assert secret not in link and a.is_visible('#copy-agent')
    request('state',secret,status=403)
    request('presence','0'*64,{'name':'bad'},401)
    token=request('presence',secret,{'name':'ProofTest'})['token']
    request('presence',secret,{'name':'Replay'},401)
    b.wait_for_selector('#agents:has-text("ProofTest")')
    assert not a.inner_text('#agent-link')
    old=request('state',token)
    assert old['messages']==[] and 'draft' not in str(old)
    assert not request('events/pending?after='+old['cursor'],token)['changed']
    request('proposals',token,{'body':'Should fail','publish':True},422)
    request('proposals',token,{'body':'Review me'},202)
    a.wait_for_selector('#pending button')
    assert not b.inner_text('#feed')
    a.click('#pending button:first-of-type')
    b.wait_for_selector('text=Review me')
    assert request('events/pending?after='+old['cursor'],token)['changed']
    state=request('state',token)
    assert len(state['messages'])==1 and state['messages'][0]['ai']
    assert a.input_value('textarea')=='Never share my draft'
    request('proposals',token,{'body':'pending','reply':state['messages'][0]['id']},202)
    request('session',token,method='DELETE')
    a.wait_for_selector('#pending button',state='detached')
    request('state',token,status=410)
    a.once('dialog',lambda dialog:dialog.accept())
    a.click('#agent')
    a.wait_for_function("document.querySelector('#agent-link').textContent.includes('#')")
    link,secret=a.inner_text('#agent-link').split('#')
    base=url+'/api/v1/'+link.split('/')[-1]+'/'
    token=request('presence',secret,{'name':'Agent2'})['token']
    a.click('#agent')
    a.wait_for_selector('text=Agent link disconnected.')
    a.wait_for_timeout(200)
    request('state',token,status=410)
    print('PASS: HTTP discovery, one-use join, remote presence, read, approval, polling, revoke')
finally:
 fixture.terminate()
