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

def call(name, expect_error=False, **args):
    msg = dict(jsonrpc='2.0', id=1, method='tools/call', params=dict(name=name, arguments=args))
    print(json.dumps(msg), file=mcp.stdin, flush=True)
    response = json.loads(mcp.stdout.readline())
    result = response['result']
    assert bool(result.get('isError')) == expect_error, response
    return json.loads(result['content'][0]['text'])

def check_invitation_timer(page):
    # Intercept just the invitation timer so the relay and HTML clock keep running.
    page.evaluate("""() => {
        const originalSetTimeout = window.setTimeout
        const originalClearTimeout = window.clearTimeout
        const timers = new Map()
        let next = 0
        window.setTimeout = (callback, delay, ...args) => {
            if (delay !== 60000) return originalSetTimeout(callback, delay, ...args)
            const id = --next
            timers.set(id, () => callback(...args))
            return id
        }
        window.clearTimeout = (id) => {
            if (id < 0) timers.delete(id)
            else originalClearTimeout(id)
        }
        window.inviteTimers = {
            ids: () => [...timers.keys()],
            fire: (id) => {
                const callback = timers.get(id)
                timers.delete(id)
                callback?.()
            },
        }
    }""")
    page.click('#invite')
    first = page.evaluate('inviteTimers.ids()[0]')
    assert first is not None and page.inner_text('#code')
    page.click('#invite')
    assert not page.inner_text('#code')
    page.click('#invite')
    current = page.evaluate('inviteTimers.ids().at(-1)')
    invitation = page.inner_text('#code')
    assert current != first and invitation
    page.evaluate('(id) => inviteTimers.fire(id)', first)
    assert page.inner_text('#code') == invitation, 'Stale timer cleared the second invitation'
    page.evaluate('(id) => inviteTimers.fire(id)', current)
    assert not page.inner_text('#code')
    assert page.evaluate('inviteTimers.ids()') == []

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
        a.wait_for_selector('#pair')
        capabilities = a.request.get(url+'/capabilities')
        assert capabilities.ok and capabilities.json()=={'mcp':True}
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
        missing = '0'*64
        for tool, field, args in (
            ('read_string','before',{'before':missing}),
            ('propose_message','reply',{'body':'Invalid reply','reply':missing}),
        ):
            error = call(tool, expect_error=True, **args)
            assert (error.get('error'),error.get('field'),error.get('retryable'))==('invalid_reference',field,False), error
        count = len(frames)
        created_after = a.evaluate('Date.now()')
        queued = call('propose_message',body='private suggestion')
        assert queued.get('status')=='pending' and queued.get('id'), queued
        assert created_after+300000 <= queued['expires'] <= a.evaluate('Date.now()')+300000
        assert call('read_string')['proposals']==[queued]
        a.wait_for_selector('#pending button')
        busy = call('propose_message', expect_error=True, body='Another proposal')
        assert busy['error']=='proposal_pending' and busy['retryable'] is True
        assert not b.inner_text('#feed') and len(frames) == count
        a.click('#pending button:first-of-type')
        b.wait_for_selector('text=private suggestion')
        a.wait_for_selector('#pending button',state='detached')
        assert call('read_string')['proposals']==[dict(queued,status='published')]
        assert call('read_string')['proposals']==[]
        b.click('#feed button')
        b.fill('textarea','public response')
        b.click('#publish')
        a.wait_for_selector('text=public response')
        messages = call('read_string')['messages']
        assert len(messages)==2 and messages[1]['reply']==messages[0]['id']
        assert a.input_value('textarea')=='secret draft'
        rejected = call('propose_message',body='Rejected suggestion')
        a.click('#pending button:text-is("Reject")')
        expiring = call('propose_message',body='Expiring suggestion')
        assert len({queued['id'],rejected['id'],expiring['id']})==3
        original_time = a.evaluate('new Date().toISOString()')
        a.clock.set_fixed_time(a.evaluate('(ms) => new Date(ms).toISOString()',expiring['expires']))
        settled = call('read_string')
        a.clock.set_fixed_time(original_time)
        assert settled['proposals']==[
            dict(rejected,status='rejected'),dict(expiring,status='expired'),
        ]
        assert settled['messages']==messages
        assert call('read_string')['proposals']==[]
        assert not any(word in str(frames) for word in ['private suggestion','secret draft','public response','Private test'])
        if a.inner_text('#code'):
            a.click('#invite')
        check_invitation_timer(a)
        a.click('#invite')
        assert len(a.evaluate('inviteTimers.ids()')) == 1
        a.once('dialog',lambda dialog: dialog.accept())
        a.click('#close')
        b.wait_for_selector('text=Room closed or expired.')
        a.wait_for_selector('text=Room closed or expired.')
        assert a.evaluate('inviteTimers.ids()') == []
        b.goto(link)
        b.wait_for_selector('text=This room has ended.')
        assert b.is_disabled('#go')
        assert not errors, errors
        print('PASS: Node pairing visibility, encrypted relay, MCP reference errors, proposal lifecycle, invitation timer, closure')
finally:
    for child in processes:
        child.terminate()
