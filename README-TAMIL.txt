Dress Shop – உங்கள் website-ல் போடும் வழி (cPanel)
====================================================
1. cPanel -> Domains (அல்லது Subdomains) -> புதிய subdomain: shop.atturcrackers.com (உங்கள் domain பெயர்)
2. cPanel -> File Manager -> அந்த subdomain folder (உதா: public_html/shop) திறக்கவும்
3. Upload -> dress-shop-hosting.zip -> பிறகு அந்த zip மேல் right click -> Extract
4. cPanel -> SSL/TLS Status -> subdomain-க்கு "Run AutoSSL" (https கிடைக்கும்)
5. Billing (உங்களுக்கு):   https://shop.atturcrackers.com/billing.html  -> முதல் முறை password உருவாக்கவும்
6. Online கடை (customer):  https://shop.atturcrackers.com/
7. மொபைலில்: Chrome-ல் billing.html திறந்து ⋮ -> Install app / Add to Home screen

தேவை: PHP 7.4 அல்லது புதியது (cPanel -> Select PHP Version), "pdo_sqlite" extension (பொதுவாக ON-ஆக இருக்கும்).
Data: data/shop.sqlite (வெளியே யாரும் பார்க்க முடியாது). Photo: uploads/ folder.
Backup: cPanel -> File Manager -> data folder-ஐ download செய்து வைக்கவும் + billing app -> அமைப்பு -> Backup.
Future mobile app: API.md பார்க்கவும்.
