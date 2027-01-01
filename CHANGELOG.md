# About page: where our products come from — 1 January 2027

The About page now says our cleaning products come from Canada, the United States and Germany (corrected by the owner). It said Germany and Japan.

# Monthly check: About and Contact pages — 1 January 2027

1. Contact has a new "How to find our shop" part (real photo of our garage door, directions button, reviews link) and a short "Before you come" list. Shorter intro text.
2. About links to each service, shows a real photo from the shop and links the 5.0 rating to Google. The ceramic step now names CarPro CQuartz UK 4.0, like the rest of the site. "4-phase" is now "3-phase", because 3 are shown.
3. Both pages have business data for Google and headings in the right order.
4. The footer on every page links to the salt stain guide, and the year is 2027.

Not changed: prices, the booking form, the menu, titles and descriptions.

# Clearer facts for AI assistants — 31 December 2026

1. New `/llms.txt`: a plain summary of the shop (address, hours, areas, services, pages). It holds no prices, so it only changes when hours, areas or services change.
2. The home page and services page say the rating comes from more than 140 Google reviews, with a link to the Google listing. Services also shows the opening hours.
3. The ceramic question on the home page now says the same as the rest of the site: CarPro CQuartz UK 4.0, 3 to 5 years.
4. The business data on the home page links to the Google listing.

Not changed: prices, the booking form, the menu, titles and descriptions.

# Guide: removing salt stains from car carpet — 31 December 2026

1. New page `/remove-salt-stains-car-carpet`: when to do it yourself and when not, steps, what to avoid, prevention, our real before and after photos, and the price of an interior detail.
2. Linked from the home page questions, services, the interior page and the cost article, and added to the sitemap.
3. When an interior price changes in `booking/catalog.js`, change this page too. A test fails if they differ.

Not changed: prices, the booking form, the menu.

# Faster pictures, site icon and a not found page — 31 December 2026

1. Pages now use smaller WebP copies of the pictures. The original `.jpg` and `.png` files stay for Google and link previews.
2. **Netlify ignores new rules in netlify.toml.** Its deploy check reports "2 redirect rules, 1 header rule" whatever the file holds, which matches the file as it was on 25 November. New header rules therefore go in `_headers`, which the build copies to dist/. The one week picture cache moved there. When you replace a picture, give it a new file name.
3. The crown icon is now a real file (`favicon.ico`, `favicon.svg`, `apple-touch-icon.png`), so Google can show it next to our results.
4. New `404.html` for wrong addresses, with links to booking and prices.
5. Every page's footer links to the interior page and the cost article.
6. Tests check that every file a page uses is published and that no picture on a page is over 150 KB.

Not changed: prices, the booking form, the menu, titles and descriptions.

# Interior detailing page — 31 December 2026

1. New page `/interior-car-detailing`: what is included, prices by vehicle size, salt stains, pet hair, extras, real photos, reviews and questions.
2. Linked from the home page, the services page and the cost article, and added to the sitemap.
3. The crossed-out $699 ceramic price is gone from the home page (package card and calculator), as the owner asked. Ceramic is still $299.
4. Photos on the new page are smaller WebP copies (`-800.webp`) so it loads faster on a phone.
5. When a price changes in `booking/catalog.js`, change this page too. A test fails if they differ.

Not changed: prices, the booking form, the menu.

# Article: what car detailing costs in Ottawa — 30 December 2026

1. New page `/car-detailing-cost-ottawa`: our prices by vehicle size, extras, totals with HST, and the range other Ottawa detailers publish (read on 30 December 2026, rivals not named).
2. Linked from the home page questions and the services page, and added to the sitemap.
3. When a price changes in `booking/catalog.js`, change this page too. A test fails if they differ.

Not changed: prices, the booking form, the menu.

# Google search improvements — 29 December 2026

1. **/services is back as a real page.** The redirect in netlify.toml never worked on the live site, so the old page stayed open with outdated prices ($159 interior, plus $79 and $120 exterior packages the booking form no longer has). Google already lists /services, so it now shows every package, price and add-on from `booking/catalog.js`. A test fails if the two ever differ.
2. Home page: the main heading now says what we do and where. The top buttons are "Book Online" and "Services & Prices". Two new questions.
3. Canonical links and the sitemap use the addresses Google already uses (/about, /booking), without .html.
4. Business data for Google: a detailing business instead of an auto repair shop, with real photos and service prices.
5. A one week picture cache was added to netlify.toml, but the live site does not use it yet. When you replace a picture, give it a new file name.
6. Opening hours on the Contact page now match Google (owner's choice): Monday to Friday 9:30 AM to 7 PM, weekends 10 AM to 6 PM.

Not changed: prices, the booking form, the menu.

# Royal Club sign-up page — 29 December 2026

1. ✅ **Join without booking:** new `/royal-club` page (perks, then details, then Stripe). Linked from the menu, home page and booking page.
2. ✅ **Emails:** the member gets a welcome email and the owner is told about every new member, including people who join while booking.
3. ✅ ⚠️ **Member prices are now $30 off every bookable package.** Changed: Royal Full $239 → $209, Ceramic $299 → $269, Tire Swap $49 → $39 for members. Regular prices are unchanged.
4. ✅ **Mobile fee** is $39 (was $29). The mobile season (April 15 to November 20) is unchanged.

# Booking form follows the mobile season — 29 December 2026

1. Mobile can only be booked for appointments from April 15 to November 20, every year. Before, it opened on April 15, 2027 and never closed.
2. The same rule applies to custom times, moving a booking, and paint correction quotes.
3. Customers can book a mobile date ahead of the season. In winter the form starts on the shop.

Not changed: prices, the $29 mobile fee, and shop bookings.

# Facebook tracking and mobile season — 28 December 2026

1. Meta Pixel removed from the website code, because Netlify already adds the same pixel (1655673162287217) to every page and visits were counted twice. **Keep the Netlify snippet: it is now the only copy.**
2. The booking form's frame no longer counts the same visit again on the booking page.
3. Home, About and Contact pages now say detailing is done at the Carp shop all year, and at the customer's address from April 15 to November 20.
4. Private booking links (manage and checkout) are no longer sent to Meta. The Netlify copy of the pixel did not skip them.
5. Google rating on the home page changed from 4.9 to 5.0, to match the Google profile (5.0 from 143 reviews on 28 December 2026) and the About page.

Not changed: how the booking form works, and all prices.

# Interior package name and price — 28 December 2026

1. "Interior & Basic Exterior" is now "Interior Rescue & Gloss Wash" on the home and services pages, the same name as the booking page.
2. Its price is $229 on the home page and in the price calculator (was $199), with "$199 with Royal Club membership" beside it, linked to the booking page, where people join.
3. "Permanent hydrophobic" is now "Long-lasting hydrophobic".
4. "Hot-water extraction" is now "shampoo extraction" on the home and services pages.
5. Clay bar removed from the Ceramic Coating package and clay treatment removed from the Noble Royal package, on the home, services and booking pages and in the price calculator. The "Clay treatment + wax" add-on stays.
6. Price calculator: package prices now use the booking page's size extras. Interior Rescue & Gloss Wash and Noble Royal: pickup truck +$19, 7–8 seat SUV and van +$29, others +$0. Ceramic Coating: SUVs +$59, truck and van +$99, others +$0. Supercars show the sedan price. The SUV and truck/van buttons are split to match booking.
7. Calculator add-ons now use the booking prices: engine bay $39 (was $45) and pet hair $39 (was $35).
8. The 2 Step Mirror Finish ($899) is removed from the price calculator and the services page.

Not changed: all other prices. The booking page already charged $229, and $199 for members. Booking emails never mentioned clay.

# Web address and shop details — 28 December 2026

1. Web address changed from nobledetailing.ca to noble-detailing.ca in all 21 places.
2. Mobile detailing removed from the main pages, including one home page review that described a home visit.
3. Shop address (138 Wescar Lane, Unit 2, Carp, Ontario) and "Serving Kanata, Stittsville and Ottawa" added to every page footer, the home and contact pages, and the business data Google reads.
4. Towns added to page titles and descriptions; booking page added to the sitemap.
5. CQuartz UK 3.0 changed to CQuartz UK 4.0 on the home and services pages.
6. Booking form and emails: shop address changed from Kanata to Carp, and CQuartz UK 3.0 to 4.0 (wording only).

Not changed: prices, how booking works, and the mobile option in the booking form (it reopens on 15 April 2027, as before).

# Client feedback — 12 December 2026

1. ✅ **No payment choice when booking:** with `BOOKING_PAYMENTS_ENABLED` off (Netlify), the last step has no Pay now / Card on file; customers pay after the detail.
2. ✅ **Cancel Royal Club on the site:** My account has Cancel membership (with a confirm step) and Keep my membership. Renewal stops; member prices continue until the paid year ends. The member and the owner get an email.
3. ✅ The member banner links to "Manage or cancel membership".

# Royal Club account — 10 December 2026

1. ✅ **My account panel:** signed-in customers get a "My account" button (shown as "Royal Club · My account" for members) with their email, membership status and renewal or end date.
2. ✅ ⚠️ **Manage membership:** opens Stripe's customer portal to update the card, see receipts or cancel renewal; it returns to the account panel. **Needs the Stripe customer portal saved once in live mode.**
3. ✅ **Log out** ends the session on the server and clears the cookie.
4. ✅ Royal Club step wording now says membership is billed separately from the detail, since the detail can be paid online.

# Trello requirements — 9 December 2026

1. ✅ **Royal Club perks:** no mobile fee for members; priority evening (4 PM+) and weekend booking (guests can book those up to 14 days ahead); corrected the "Save $30 on every detail" banner (Royal Full and Ceramic have no member discount).
2. ✅ **Running total** at the bottom of every booking step.
3. ✅ **Rim & tire cleanup** add-on ($50).
4. ✅ ⚠️ **Review and pay, or card on file:** Stripe Checkout for pay now (total + 13% HST) or saving a card, with automatic release of unpaid holds and an optional Stripe webhook. **Off until `BOOKING_PAYMENTS_ENABLED=true`; test in Stripe test mode first.**
5. ✅ **Reminder emails** the day before and the morning of (hourly Netlify scheduled function). Email only, by decision; no SMS.
6. ✅ **Reschedule or cancel link** in confirmation and reminder emails, open until 24 hours before; cancelling a paid booking refunds it automatically.

# Client booking changes — 16 November 2026

Markers: ✅ implemented and locally checked · ⚠️ activation needs external setup.

1. ✅ **Package selection:** selecting a package advances immediately; removed the package Continue button.
2. ✅ **Package order:** Noble Royal Full Package → Interior Rescue & Gloss Wash → Deep Interior Detail → Ceramic Coating → Paint Correction → Mobile Tire Swap.
3. ✅ **Descriptions:** expanded package inclusion bullets. Royal includes full interior, full exterior, clay, wax, premium products and a 1-week guarantee. Removed polishing from its booking, home-page and services-page descriptions.
4. ✅ **Paint Correction:** removed booking price; “Request a quote” opens a dedicated form with vehicle type, year, make, model, colour, paint concerns, notes, location/address, preferred date/time, name, phone and email. No add-ons or Royal Club steps.
5. ✅ **Ceramic Coating:** $329 regular / $299 Royal Club. Sedan/coupe +$0; SUVs +$59; trucks/vans +$99; boats starting at +$599, depending on size.
6. ✅ **Add-ons:** fabric seat ceramic $39/seat, carpet ceramic $39/carpet and leather ceramic $49/seat, each with its own counter and requested benefits. Sedan/coupe counters cap at four each. Added Unfog windows $59. Rain-repellent is $89 for all windows, including both windshields, lasting 3–5 years.
7. ✅ **Times:** slots every 2.5 hours, three cars per slot with server capacity enforcement, plus a custom-time request option. Weekday 8 AM start is an assumption; weekends retain 10:30 AM opening.
8. ✅ ⚠️ **Royal Club payment:** added hosted Stripe checkout for the $16.95 annual charge. Discounts require server-verified payment and active subscription. **Stripe credentials and a deployed payment test are still required.**
9. ✅ **Multi-car discount:** added the “Want to add another car? Save $20 on each car ($40 off both)” prompt before confirmation. Each car gets its own package, size, make/model and add-ons. Review and confirmation itemize $20 off every car.
10. ✅ ⚠️ **Real submissions:** removed demo mode and added persistent booking/quote APIs, owner email delivery, server validation, retry protection and email sign-in. Recipient: `almasrirame444@gmail.com`. **Netlify deployment, Resend credentials and a verified sender are still required before messages can reach the owner.**

Validation: nine automated server/rules tests passed, including payment gating, email failure/retry and concurrent capacity. Desktop/mobile browser checks passed using simulated external responses. No live charge or email was made. See `BOOKING-INTEGRATION.md` for activation instructions.
