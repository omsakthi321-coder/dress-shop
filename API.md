# Dress Shop server API (for a future Android / iPhone app)

All calls go to `https://<your-site>/api.php`. Responses are JSON: `{ "ok": true, ... }` or `{ "ok": false, "error": "..." }`.
POST bodies are JSON (send as `text/plain` or `application/json`).

## Public (customer app)
| Call | Body / query | Returns |
|---|---|---|
| `GET api.php?action=ping` | – | `{app:"dressshop", setup:bool}` |
| `GET api.php?action=catalog` | – | `{shop, promo, products[]}` – products have id, code, name, cat, size, color, price, mrp, stock, photo, desc, feat, created |
| `POST {action:"coupon", code, sub}` | | `{ok, code, off}` |
| `POST {action:"order", order:{name, phone, addr, delivery:"shop"/"home", note, coupon, items:[{pid, qty}]}}` | | `{ok, no, total, off, del}` (prices are taken from the server) |

Photo ids that start with `uploads/` are files on the same site: `https://<your-site>/<photo>`.

## Owner (billing app) – needs `key`
| Call | Body | Returns |
|---|---|---|
| `setup` | `{password, device}` (first time only) | `{token}` |
| `login` | `{password, device}` | `{token}` – send it as `key` in every call below |
| `push` | `{key, records:[{type, data}]}` | saves records (newest `updated` wins) |
| `pull` | `{key, types?:[...]}` | `{data:{type:[records]}}` |
| `photo` | `{key, data:<base64 jpeg/png/webp>, name}` | `{id:"uploads/..."}` |
| `password` | `{key, password}` | new `{token}`; all other devices must log in again |
| `logout` | `{key}` | |

Record types: products, bills, customers, payments, purchases, suppliers, expenses, returns, orders, shop, promo.
Every record has `id` and `updated` (milliseconds); deleted records have `deleted:true`.
