# What is left in the WordPress site, and what I did with it

Analysed 19 October 2026 through the REST API, which reaches the real
database even though the front end serves the NovaVida shell.

---

## 1. Three more properties — recovered, and now on the new site

The best find. The Traveler theme injected a "RELATED TOURS" block into
`/faqs`, and that rendered block is the **only surviving record** of these.
The theme's own post types (`st_hotel`, `st_rental`, and ten other names I
tried) are not exposed to the REST API at all, so nothing else could see them.

| Property | Where | Price | Sleeps |
|---|---|---|---|
| Urban Artisan Luxury Suites by Totalstay | 22 Salt River Road, Woodstock, 7925 | **R1 500** | 3 |
| Point Break Luxury Apartments | 3 Main Road, Green Point, 8051 | **R2 200** | 4 |
| Crystal Towers Studio | Rialto Road, Century City, 7441 | **R3 200** | 3 |

A fourth, **SUNSET HILL 2 Apartment, Sunset Beach**, sleeps 2 but its price
printed as **R0.00** — it was never set. I have not invented one, so it is
not on the site. Tell me the rate and it goes in.

All three are live in the collection now. Every claim on them is **null, not
false**: the certificate reads "The host has not told us either way", because
nobody has. They score `–` rather than `0/8`, and they disappear the moment a
guest filters on backup power — which is correct, and is exactly what the
three-state model is for. They earn a badge the same way any other listing
does: you state the claim, you send evidence, we approve it.

They have no photographs. The card says "No photograph yet" rather than
rendering a broken image. Send me pictures and they are finished.

---

## 2. Two things you should NOT publish

### The privacy policy

`/privacy-and-cookies`, 20 936 characters, dated 2015. It opens:

> "Your privacy is important to us. We value your trust and are committed to
> protecting and safeguarding any personal information you give us."

It talks about subsidiaries, corporate accounts and a Customer Service
department. It does **not** mention POPIA. Not once. It does not mention
South Africa. Not once.

That is a large travel company's policy with your name pasted over it. Two
problems, either of which is enough on its own:

- **It is legally wrong for you.** POPIA governs your business, and a policy
  that never mentions it does not satisfy it.
- **It describes a company you are not.** Data transfers, group companies and
  corporate programmes you do not have.

I have not carried it across. A correct one is a short document that
describes what *you* actually do: you take a name, an email and a phone
number through a form, you email it to yourself, and you keep a copy on your
own server. That is almost the whole policy. Ask me and I will write it.

### "2000+ Hosts, 1200+ contributors, 3000 cities"

That is on `/become-local-host`. You have eight listings.

On any site those numbers are a lie. On *this* site they are fatal, because
the entire argument you are making is that you only say what you can prove.
A guest who catches one invented number has no reason to believe the
verified badge either. Not carried across.

The same page's **structure** is good and I can reuse it: sign up, add your
property, get bookings. It is only the numbers that have to go.

---

## 3. Worth having, with edits

### `/about-us` (6 360 characters)

Genuinely yours in parts — "At Express BnB, our journey began with a simple
yet profound idea: to share the unparalleled beauty and diversity of Africa
with the world." Your name is on it as Founder.

But it needs work before it goes up:

- Half the page is about **Southern Africa Leisure Tours for You**, a
  different company. The two have been pasted together.
- It says "over 16 years of industry expertise" in one paragraph and "over 8
  years" in another.
- "100+ partner, 2K+ properties, 300+ destinations, 40K+ booking" — the same
  invented-numbers problem as above.
- The leadership team lists Eva Porter, Donald Wolf and Charlie Harrington
  alongside you. Those are the Traveler theme's demo names.

Say the word and I will cut it to the part that is true and write it properly.

### `/legal` (910 characters, January 2023)

This one is **clean and genuinely yours** — ten numbered obligations for
guests using a BNB platform under South African law: pay promptly, report
damage, do not exceed the agreed occupancy, do not sublet. Specific, sober
and correct.

It is the right basis for a Terms page, which the footer currently has no
link to. Ready when you want it.

### `/faqs`

Mixed. These answers are plainly yours and worth keeping:

- "We serve South Africa, Mozambique, Thailand, Zanzibar and many more areas."
- "We currently only accepting EFT until we integrate Visa."

These are not, and contradict the ones above:

- "tenant screening, rental property marketing, tenant management, rental
  collections" — property-management boilerplate, not what you sell.
- "We accept all major credit cards, as well as PayPal and Apple Pay" — the
  same page says EFT only.
- "a 30-day money-back guarantee on all of our services" — for accommodation?

### `/contact`

Confirms what the new site already carries, and adds the second line:
**+27 76 874 2938**, support@expressbnb.co.za, info@expressbnb.co.za,
Wraysbury Close, Newlands, Cape Town, 7700.

---

## 4. The media library

53 items, 32 of them 900px or wider. Almost all are duplicates — the same
photographs re-uploaded with `-1`, `-2`, `-3` suffixes — plus a set of stock
Pexels images. The distinct originals are the ones already used on the
journal. **No new property photographs.** You will have to supply those.

---

## 5. What I changed on the site today

- **"Reserve" is now "Book"** everywhere, as you asked. The button reads
  *Book these dates*, the panel *Request this booking*, and the confirmation
  *Booking request sent.*
- The three recovered properties are in the collection, with honest empty
  certificates and photograph placeholders.
- Cards and listing pages handle a missing photograph instead of rendering a
  broken image.

---

## What I need from you to finish

1. A photograph for each of the three recovered properties.
2. The nightly rate for SUNSET HILL 2.
3. For each: does it have backup power, what does it carry, is there fibre,
   armed response? Blank is a fine answer — blank is honest.
4. A yes on the privacy policy, the Terms page and the About page, and I
   write all three properly.
