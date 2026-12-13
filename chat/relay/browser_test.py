"""Run from chat/relay with Python Playwright, Node 24 and a Chromium build."""
import json
import os
import subprocess
from playwright.sync_api import sync_playwright

processes = []
def node(script):
    child = subprocess.Popen(['node', script], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    processes.append(child)
    return child

def call(name, **args):
    msg = dict(jsonrpc='2.0', id=1, method='tools/call', params=dict(name=name, arguments=args))
    print(json.dumps(msg), file=mcp.stdin, flush=True)
    response = json.loads(mcp.stdout.readline())
    return json.loads(response['result']['content'][0]['text'])

try:
    relay = node('fixture.mjs').stdout.readline().strip()
    url = node('host.mjs').stdout.readline().strip()
    mcp = node('http_test_client.mjs' if os.getenv('STRING_HTTP_TEST') else 'mcp.mjs')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        a = browser.new_page()
        b = browser.new_page(viewport={'width':390,'height':844})
        errors = []
        frames = []
        for page in [a,b]:
            page.set_default_timeout(5000)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('websocket', lambda ws: ws.on('framesent', lambda data: frames.append(data)) if ws.url.startswith(relay) else None)
        a.goto(url)
        a.fill('[name=name]','saint')
        a.fill('[name=title]','Private test')
        a.fill('#relay',relay)
        a.click('#go')
        a.click('#invite')
        link = a.inner_text('#code')
        b.goto(link)
        b.fill('[name=name]','lempa')
        b.click('#go')
        b.wait_for_selector('#send')
        a.fill('textarea','secret draft')
        code = call('connect_string')['code']
        a.once('dialog',lambda dialog: dialog.accept(code))
        a.click('#pair')
        a.wait_for_selector('text=Disconnect AI')
        assert call('read_string')['messages'] == []
        count = len(frames)
        assert call('propose_message',body='private suggestion')['status']
        a.wait_for_selector('#pending button')
        assert not b.inner_text('#feed') and len(frames) == count
        a.click('#pending button:first-of-type')
        b.wait_for_selector('text=private suggestion')
        b.click('#feed button')
        b.fill('textarea','public response')
        b.click('#publish')
        a.wait_for_selector('text=public response')
        messages = call('read_string')['messages']
        assert len(messages)==2 and messages[1]['reply']==messages[0]['id']
        assert a.input_value('textarea')=='secret draft'
        assert not any(word in str(frames) for word in ['private suggestion','secret draft','public response','Private test'])
        a.once('dialog',lambda dialog: dialog.accept())
        a.click('#close')
        b.wait_for_selector('text=Room closed or expired.')
        b.goto(link)
        b.wait_for_selector('text=This room has ended.')
        assert b.is_disabled('#go')
        assert not errors, errors
        print('PASS: encrypted relay, two profiles, MCP approval, reply, closure')
finally:
    for child in processes:
        child.terminate()
