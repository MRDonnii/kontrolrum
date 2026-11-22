#!/usr/bin/env python3
# WebKitGTK driver for tools/cam-flicker-check.mjs --browser=gtk (the engine of the Linux desktop app): loads the page in an
# OFFSCREEN window (nothing is shown on the screen), runs the check's page script at document start, starts the recording
# after the settle time and prints the recorder (window.__camRec) and the page's capabilities as JSON.
#   python3 tools/cam-flicker-gtk.py <url> <cookie name=value> <page script file> <secs> <settle secs> <w> <h>
import json, sys
import gi
gi.require_version('Gtk', '3.0'); gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, GLib, WebKit2, Soup

url, cookie, script, secs, settle, w, h = sys.argv[1], sys.argv[2], open(sys.argv[3]).read(), float(sys.argv[4]), float(sys.argv[5]), int(sys.argv[6]), int(sys.argv[7])
ctx = WebKit2.WebContext.new_ephemeral()
ucm = WebKit2.UserContentManager()
ucm.add_script(WebKit2.UserScript(script, WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserScriptInjectionTime.START, None, None))
view = WebKit2.WebView(web_context=ctx, user_content_manager=ucm)
s = view.get_settings(); s.set_enable_media_stream(True); s.set_enable_mediasource(True); s.set_media_playback_requires_user_gesture(False)
name, value = cookie.split('=', 1)
host = url.split('/')[2].split(':')[0]
c = Soup.Cookie.new(name, value, host, '/', -1)
win = Gtk.OffscreenWindow(); win.set_default_size(w, h); win.add(view); win.show_all()
out = {}
def js(code, cb):
    def done(v, res):
        try:
            r = v.evaluate_javascript_finish(res); cb(r.to_string() if r else None)
        except Exception as e:
            cb('ERR ' + str(e))
    view.evaluate_javascript(code, -1, None, None, None, done)
def start(*_):
    js('window.__camRec && (window.__camRec.t0 = performance.now()); "ok"', lambda r: None); return False
def finish(*_):
    def got(r):
        print(r); Gtk.main_quit()
    js('JSON.stringify({ ...window.__camRec, tiles: [...window.__camRec.tiles], caps: window.__camCaps })', got); return False
def go(*_):
    view.load_uri(url); GLib.timeout_add(int(settle * 1000), start); GLib.timeout_add(int((settle + secs) * 1000), finish); return False
ctx.get_cookie_manager().add_cookie(c, None, lambda *a: go())
GLib.timeout_add(120_000 + int((settle + secs) * 1000), lambda *a: (print('{"timeout":true}'), Gtk.main_quit()))
Gtk.main()
