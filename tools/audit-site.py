"""
Audit any website the way a customer meets it: on a phone.

    python tools/audit-site.py https://example.co.za

Measures the four things that decide whether a small business site earns a phone
call, and nothing else:

  1. Seconds before anything appears      (median of 3 loads, never one reading)
  2. Whether tapping the phone number works
  3. What one visit costs in mobile data
  4. How many buttons are too small for a thumb

Why the median of three: a single cold load is not evidence. During prospecting,
one vet site read 7 285 ms once and 1 706 ms as a median, and an attorney read
16 579 ms once and 1 901 ms on the next two runs. A claim built on an outlier is
one the owner disproves by refreshing, which costs more credibility than the
finding was worth.

Output is written so the lines can go straight into a reply, unedited.
"""
import statistics
import sys

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit("Playwright is not installed.  pip install playwright && playwright install chromium")

PHONE = {"width": 390, "height": 844}
RUNS = 3
DATA_COST_PER_GB = 85.0          # rand, typical SA prepaid
SLOW_MS = 3000                   # most people leave at about three seconds
MIN_TAP = 44                     # the usual minimum touch target, in CSS pixels

PROBE = """() => {
  const vw = document.documentElement.clientWidth;
  let small = 0, examples = [];
  for (const el of document.querySelectorAll('a,button')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (el.offsetParent === null) continue;
    if (r.height < 44 || r.width < 44) {
      small++;
      if (examples.length < 3)
        examples.push(Math.round(r.width) + 'x' + Math.round(r.height) + ' "' +
                      (el.innerText || '').trim().slice(0, 18) + '"');
    }
  }
  const tels = [...document.querySelectorAll("a[href^='tel:']")].map(a => a.getAttribute('href'));
  return {
    small, examples, tels,
    wa: document.querySelectorAll("a[href*='wa.me'],a[href*='whatsapp']").length,
    scrollW: document.documentElement.scrollWidth, vw,
    viewport: !!document.querySelector('meta[name=viewport]'),
  };
}"""

# A tel: link that still carries the theme's demo number dials nothing. Seen in
# the wild on a real guest house: tel:(123) 456 7890.
PLACEHOLDER_TEL = ("123", "456 7890", "555", "0000000", "1234567", "987")


def audit(url: str) -> dict:
    weights, firsts, last = [], [], None
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for i in range(RUNS):
            page = browser.new_page(viewport=PHONE, is_mobile=True)
            total = {"b": 0}

            def on_response(resp, total=total):
                try:
                    if resp.request.resource_type in ("document", "script", "stylesheet", "image", "font"):
                        total["b"] += len(resp.body())
                except Exception:
                    pass                      # redirects have no body; not an error

            page.on("response", on_response)
            try:
                page.goto(url, wait_until="load", timeout=60000)
                page.wait_for_timeout(1500)
            except Exception as e:
                page.close()
                if i == RUNS - 1 and not firsts:
                    return {"error": str(e)[:120]}
                continue

            fcp = page.evaluate(
                "()=>{const e=performance.getEntriesByType('paint')"
                ".find(x=>x.name==='first-contentful-paint');return e?Math.round(e.startTime):null}")
            if fcp:
                firsts.append(fcp)
            weights.append(total["b"])
            last = page.evaluate(PROBE)
            page.close()
        browser.close()

    if not firsts:
        return {"error": "could not load the page"}

    return {
        "fcp": int(statistics.median(firsts)), "runs": firsts,
        "kb": int(statistics.median(weights) / 1024) if weights else 0,
        **(last or {}),
    }


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("usage: python tools/audit-site.py https://example.co.za")
    url = sys.argv[1]
    if not url.startswith("http"):
        url = "https://" + url

    print(f"\nAuditing {url} at {PHONE['width']}px, {RUNS} loads\n")
    r = audit(url)
    if "error" in r:
        print(f"  COULD NOT LOAD: {r['error']}")
        print("  If it genuinely does not resolve, that is the finding -- and the strongest one there is.")
        return

    print(f"  First content     {r['fcp']} ms   (runs: {', '.join(str(x) for x in r['runs'])})")
    print(f"  Page weight       {r['kb']} KB  ~ R{r['kb'] * 1024 / 1_073_741_824 * DATA_COST_PER_GB:.2f} of prepaid data per visit")
    print(f"  Tap targets <44px {r['small']}" + (f"   e.g. {'; '.join(r['examples'])}" if r["examples"] else ""))
    print(f"  Tap-to-call links {len(r['tels'])}")
    print(f"  WhatsApp links    {r['wa']}")
    print(f"  Sideways scroll   {'YES -- ' + str(r['scrollW']) + 'px on a ' + str(r['vw']) + 'px screen' if r['scrollW'] > r['vw'] + 2 else 'no'}")
    print(f"  Viewport meta     {'present' if r['viewport'] else 'MISSING -- the page is not mobile-ready at all'}")

    fake = [t for t in r["tels"] if any(p in t for p in PLACEHOLDER_TEL)]
    if fake:
        print(f"  PLACEHOLDER PHONE {fake}  <- tapping call dials a number that does not exist")

    print("\n  --- findings worth saying out loud, pick two ---")
    said = []
    if fake:
        said.append("The call button on your site dials a number that does not exist -- it is still the theme's placeholder.")
    if not r["tels"]:
        said.append("There is no tap-to-call link anywhere. On a phone your number has to be memorised and dialled by hand.")
    if r["fcp"] > SLOW_MS:
        said.append(f"It takes {r['fcp']/1000:.1f} seconds before anything appears on a phone. Most people give a site about three.")
    if r["scrollW"] > r["vw"] + 2:
        said.append(f"The page is {r['scrollW']}px wide on a {r['vw']}px screen, so it scrolls sideways.")
    if r["kb"] > 1500:
        said.append(f"The page pulls about {r['kb']/1024:.1f} MB, roughly R{r['kb']*1024/1_073_741_824*DATA_COST_PER_GB:.2f} of someone's prepaid data before they have decided anything.")
    if r["small"] > 25:
        said.append(f"{r['small']} buttons and links are smaller than a thumb can reliably hit.")
    if not r["viewport"]:
        said.append("The page has no viewport tag, so a phone shows it zoomed out like a desktop page.")

    if said:
        for s in said:
            print(f"   - {s}")
    else:
        print("   - Nothing worth complaining about. Tell them so -- it is worth more than a sale.")
    print()


if __name__ == "__main__":
    main()
