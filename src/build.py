# Builds the site into ../hosting/ :
#   index.html   – customer online shop (home page)
#   billing.html – shop billing app (owner)
#   api.php      – server for both (SQLite database made automatically in data/)
import os, shutil, json
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, '..', 'hosting')
os.makedirs(out, exist_ok=True)
rd = lambda f: open(os.path.join(here, f), encoding='utf-8').read()
def fill(html, parts):
    for k, v in parts.items():
        assert html.count(k) == 1, k
        html = html.replace(k, v.replace('</script', '<\\/script'))
    return html
def write(name, text):
    open(os.path.join(out, name), 'w', encoding='utf-8').write(text); print('built', name, len(text))

qr, bar = rd('vendor/qrcode.min.js'), rd('vendor/JsBarcode.code128.min.js')
write('billing.html', fill(rd('shell.html'), {'/*CSS*/': rd('style.css'), '/*HELP*/': rd('help.html'), '/*VENDOR*/': qr + '\n' + bar, '/*APP*/': rd('i18n.js') + '\n' + rd('app.js')}))
shop = fill(rd('shop.html'), {'/*VENDOR*/': qr, '/*APP*/': rd('i18n.js') + '\n' + rd('shop.js')})
write('index.html', shop)
write('shop.html', shop)  # old link name keeps working
for f in ['api.php', 'sw.js', 'manifest.json', 'shop-manifest.json', 'htaccess.txt', 'API.md']:
    if os.path.exists(os.path.join(here, f)):
        shutil.copy(os.path.join(here, f), os.path.join(out, '.htaccess' if f == 'htaccess.txt' else f))
for f in ['icon-192.png', 'icon-512.png']:
    shutil.copy(os.path.join(here, '..', f), os.path.join(out, f))
os.makedirs(os.path.join(out, 'data'), exist_ok=True)
deny = "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n"
open(os.path.join(out, 'data', '.htaccess'), 'w').write(deny)
open(os.path.join(out, 'data', 'index.html'), 'w').write('')
