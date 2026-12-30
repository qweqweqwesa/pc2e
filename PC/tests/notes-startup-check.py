"""Real Chromium UI smoke check. Requires Python Playwright and npm dependencies.
Run after npm run build; pass --dev to cover React StrictMode startup.
ARCHIVE_BROWSER_PATH may select an already installed Chromium executable.
This is a browser UI check, not a Windows WebView2/Firebase login test.
"""
import asyncio, json, os, subprocess, sys, tempfile
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
async def check():
    errors=[]
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get('ARCHIVE_BROWSER_PATH'),args=['--no-sandbox','--disable-dev-shm-usage','--no-zygote'])
        try:
            page=await browser.new_page(viewport={'width':1365,'height':900})
            await page.add_init_script("""if(!localStorage.getItem('archive.preview.arcade.profile')) localStorage.setItem('archive.preview.arcade.profile',JSON.stringify({revision:1,data:{version:1,bestStack:45,bestSnake:30,plays:{packs:{count:3,last:1}},packs:{opened:7,counts:{'old-card':2},gallery:[]}}}));""")
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
            for attempt in range(30):
                try:
                    await page.goto('http://127.0.0.1:1472/');break
                except Exception:
                    if attempt==29:raise
                    await asyncio.sleep(.2)
            body=page.get_by_role('textbox',name='메모 본문',exact=True)
            await body.wait_for()
            assert await page.get_by_role('button',name='홈',exact=True).count()==0
            assert await page.get_by_role('button',name='블록',exact=True).count()==0
            await body.fill('시작 오류 회귀 검사')
            await page.get_by_role('button',name='메모 더보기',exact=True).click()
            await page.get_by_role('menuitem',name='템플릿 삽입',exact=True).click()
            await page.get_by_role('menuitem',name='회의',exact=True).click()
            await page.wait_for_timeout(400)
            assert '회의 주제' in await body.inner_text()
            await page.reload()
            await body.wait_for()
            assert '시작 오류 회귀 검사' in await body.inner_text()
            await page.get_by_role('button',name='Arcade',exact=True).first.click()
            await page.get_by_role('button',name='테트리스',exact=False).first.wait_for()
            text=await page.locator('body').inner_text()
            assert 'GBA' not in text and 'Nintendo DS' not in text and '브라우저' not in text and '카드팩' not in text
            assert '벽돌깨기' in text and '스네이크' in text
            await page.get_by_role('button',name='테트리스',exact=False).first.click()
            await page.get_by_role('button',name='게임 목록',exact=True).click()
            await page.reload()
            await page.get_by_role('button',name='테트리스',exact=False).first.wait_for()
            await page.evaluate("localStorage.setItem('archive.navigation.lastSection','home')")
            await page.reload()
            await body.wait_for()
            previous=await page.evaluate("JSON.parse(localStorage.getItem('archive.preview.arcade.profile')).data")
            assert previous['packs']['opened']==7 and previous['packs']['counts']=={'old-card':2}
            assert previous['plays']['stack']['count']==1
            settings_button=page.get_by_role('button',name='앱 설정 및 더보기',exact=True)
            await settings_button.click()
            menu=page.get_by_role('menu')
            await expect(menu).to_be_visible()
            await page.keyboard.press('End')
            await expect(menu.get_by_role('menuitem').last).to_be_focused()
            await page.keyboard.press('Escape')
            await expect(menu).to_have_count(0)
            await expect(settings_button).to_be_focused()

            await page.set_viewport_size({'width':760,'height':640})
            await settings_button.click()
            await menu.get_by_role('menuitem',name='설정…',exact=True).click()
            settings=page.get_by_role('dialog',name='설정',exact=True)
            search=settings.get_by_role('searchbox',name='설정 검색')
            await search.click(button='right')
            await expect(settings.get_by_role('menu')).to_be_visible()
            await page.keyboard.press('Escape')
            await expect(settings.get_by_role('menu')).to_have_count(0)
            await expect(settings).to_be_visible()
            await expect(search).to_be_focused()
            await settings.get_by_role('button',name='메모 백업',exact=True).click()
            row_label=settings.locator('.settings-row > div:first-child').first
            assert (await row_label.bounding_box())['height'] < 100
            await settings.get_by_role('button',name='닫기',exact=True).click()

            await page.set_viewport_size({'width':960,'height':640})
            await page.get_by_role('button',name='감상 기록',exact=True).click()
            await page.get_by_role('button',name='감상 기록 추가',exact=True).click()
            editor=page.get_by_role('dialog',name='감상 기록 추가',exact=True)
            await expect(editor).to_be_visible()
            await expect(editor).to_have_css('position','fixed')
            # Hit the left padding, away from the heading and form controls.
            box=await editor.bounding_box()
            await page.mouse.click(box['x']+6,box['y']+box['height']/2)
            await expect(editor).to_be_visible()
            await page.mouse.click(4,4)
            await expect(editor).to_have_count(0)
            assert not errors,errors
            print(json.dumps({'mode':'dev' if '--dev' in sys.argv else 'production','notes_first_mount':True,'edit_and_reload_persistence':True,'tools_hidden_in_more_menu':True,'template_insertion':True,'retired_players_and_browser_absent':True,'card_packs_absent':True,'old_game_save_preserved':True,'dialog_and_menu_regressions':True,'console_errors':errors,'windows_native_execution':False,'live_firebase_login':False},ensure_ascii=False))
        finally:await browser.close()
with tempfile.TemporaryFile() as log:
    args=['node','node_modules/vite/bin/vite.js']
    if '--dev' not in sys.argv:args+=['preview']
    server=subprocess.Popen(args+['--host','127.0.0.1','--port','1472','--strictPort'],cwd=ROOT,stdout=log,stderr=log)
    try:asyncio.run(check())
    finally:server.terminate();server.wait(timeout=10)
