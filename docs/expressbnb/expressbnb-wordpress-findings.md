# The three Express BNB listings — what is actually in the database

Analysed 19 October 2026, against the live site's REST API.

## The answer

**The three listings were never filled in.** They are not hidden behind the
broken `.htaccess`, and they are not recoverable, because there is nothing
there to recover. Each one is a name, a price and two empty variations.

I previously told you these were blocked by the redirect problem. That was
wrong, and this corrects it.

## What exists

| Id | Name | Price | Variations |
|----|------|-------|-----------|
| 13275 | The Reservoir Pod | **R2 700.00** | 13276, 13277 |
| 13273 | Signature Lux Hotel by ONOMO, Foreshore | **R5 200.00** | 13274, 13278 |
| 13271 | Homey 2-bedroom apartment & loft space – 5 Night | **R8 400.00** | 13272 |

All three: created 9 July 2024, status `publish`, type `variable`,
`sold_individually`, currency ZAR.

The third names its own term: 5 nights at R8 400 is **R1 680 a night**.

## What does not exist

For all three, on two independent endpoints:

- `description` — 0 characters
- `short_description` — 0 characters
- `content` — 0 characters
- `excerpt` — 0 characters
- `featured_media` — `0`
- `images` — `[]`
- attached media (`/wp/v2/media?parent=`) — none
- `categories`, `tags`, `attributes` — all empty
- variation attributes — empty, so the variations do not encode nights or
  room types either

## How this was established

The site is WordPress + WooCommerce + Elementor. The product post type
registers as `rest_base=product` (singular), which is why the usual
`/wp/v2/products` finds nothing.

Three routes were queried, all through `?rest_route=`, which bypasses the
broken rewrite rules entirely:

1. `/wc/store/v1/products` — the public WooCommerce Store API, no
   authentication required. Returned all three with prices.
2. `/wp/v2/product?include=…` — WordPress core. Agreed with the Store API:
   content and excerpt empty, no featured image.
3. `/wp/v2/media?parent=…` — returned an empty array.

**The control that makes this conclusive:** the same API, on the same site,
through the same `?rest_route=` method, returned all nine blog posts with
their full bodies — between 3 500 and 17 250 characters each, plus 32
images. So the API returns content when content exists. For these three
products it returns nothing, because there is nothing.

## What is still true about the front end

`https://www.expressbnb.co.za/product/the-reservoir-pod/` still serves the
2 753-byte NovaVida shell, with `og:image` pointing at
`novavidabusinesssolutions.co.za`. That is the `.htaccess` problem and it is
real — it just affects the rendered pages, not the database underneath.

## What to do with this

To put these three into the new site you need to supply, for each one:
the suburb, a sentence describing it, how many it sleeps, bedrooms and
bathrooms, a photograph, and the load-shedding and security claims.

The prices above are real and can go in as they stand. The ONOMO one is on
the Foreshore, so Cape Town CBD; the other two give no location away.

Send me those details and I will add them properly, through `submit.html`
or straight into `assets/data.json`.
