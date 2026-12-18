# Builds ../index.html (single file app) from the pieces in this folder.
import os
here = os.path.dirname(os.path.abspath(__file__))
rd = lambda f: open(os.path.join(here, f), encoding='utf-8').read()
html = rd('shell.html')
vendor = rd('vendor/qrcode.min.js') + '\n' + rd('vendor/JsBarcode.code128.min.js')
parts = {'/*CSS*/': rd('style.css'), '/*HELP*/': rd('help.html'), '/*VENDOR*/': vendor, '/*APP*/': rd('i18n.js') + '\n' + rd('app.js')}
for k, v in parts.items():
    assert html.count(k) == 1, k
    html = html.replace(k, v.replace('</script', '<\\/script'))
open(os.path.join(here, '..', 'index.html'), 'w', encoding='utf-8').write(html)
print('built', len(html))
