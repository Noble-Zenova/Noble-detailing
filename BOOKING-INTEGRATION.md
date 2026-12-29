# Booking deployment

The maintained website is `Noble-detailing-main`. The sibling `Noble_Detailing_Booking_Code` folder and original ZIP are historical copies. Do not copy them over the updated website. `booking-source-hashes.json` records the original import.

The integrated page is `booking.html`, using `booking/embed.html` to isolate booking styles. Netlify rewrites `/booking` and `/booking/` to the integrated page. Existing `booking.html` links still work. The website navigation, footer and generic callback modal are retained.

## Activate on Netlify

1. Use this directory as the Netlify project base directory. Install with `npm ci`. The supplied config runs `npm run build`, publishes `dist/` and bundles server functions. A static drag-and-drop upload alone will not install the backend.
2. Add the following Netlify environment variables with Functions scope. See `.env.example`:
   - `RESEND_API_KEY`: email service API key.
   - `BOOKING_FROM_EMAIL`: a sender on a domain verified in Resend.
   - `BOOKING_OWNER_EMAIL`: `almasrirame444@gmail.com` (confirmed recipient).
3. Redeploy so Functions receive the variables. Netlify Blobs supplies persistent private storage. Data stores are separated by deploy context, keeping local/preview activity away from production.
4. Submit a test booking and paint correction quote in a deploy preview with Resend configured. Verify the owner inbox and Resend delivery logs. The interface requires email-provider acceptance before reporting success.

Royal Club checkout is disabled by default. To re-enable it, set `ROYAL_CLUB_ENABLED=true`, `STRIPE_SECRET_KEY`, and `SITE_ORIGIN=https://noble-detailing.ca` in Netlify Functions and redeploy. Test with a Stripe test key first. Sign in, complete a CAD $16.95 test purchase and confirm the discount applies; then sign in from another browser with the same email and confirm it applies there too. Stripe manages annual renewals, cancellations and refunds.

### Online payment at booking (pay now or card on file)

Set `BOOKING_PAYMENTS_ENABLED=true` (with `STRIPE_SECRET_KEY` and `SITE_ORIGIN`) to require one of the two at the review step. Without it, bookings stay "pay after the job".

- **Pay now:** Stripe Checkout for the service total plus 13% HST. Not offered for boats (starting estimate) or custom time requests.
- **Save a card:** Stripe Checkout in setup mode saves the card on a Stripe customer. Charge it after the detail, or for the $50 same-day/no-show fee, from the customer's page in the Stripe dashboard.
- The time slot is held while the customer is at Stripe (30 minutes). The booking is confirmed and emailed only after Stripe succeeds. Unpaid holds are released automatically.
- **Webhook (recommended):** in Stripe → Developers → Webhooks, add `https://noble-detailing.ca/api/stripe-webhook` for `checkout.session.completed` and `checkout.session.expired`, then set `STRIPE_WEBHOOK_SECRET`. This confirms bookings even if the customer closes the tab after paying. Without it, the hourly job picks those up within an hour.

### Reminders, reschedule and cancel

- `netlify/functions/reminders.mjs` runs hourly (Netlify scheduled function). It emails a reminder the day before (24–27 hours ahead) and from 7 AM on the day. Emails use Resend; there is no SMS.
- Confirmation and day-before emails include a private link (`/booking?manage=…`) to reschedule or cancel online until 24 hours before arrival. After that, the page asks the customer to call.
- Cancelling a booking paid online refunds it in full automatically. Rescheduling and cancelling free the old time slot and email both the owner and the customer.
- Only bookings made after this release are in the reminder index, so earlier bookings get no automatic reminders.

### Joining the Royal Club without booking

- `royal-club.html` (also `/royal-club`) shows the perks, then a short form (name, email, phone), then Stripe Checkout for the card. No booking or sign-in code is needed. The menu, home page and booking page link to it.
- After payment the member gets a welcome email and the owner gets a "New Royal Club member" email. This also covers people who join during a booking.
- Members are listed in Stripe → Customers / Subscriptions, with name and phone. Discounts apply when they log in with that email. The browser they joined from is logged in already.
- An email that already has an active membership is refused. A second attempt closes the first unpaid checkout.
- The return page, the Stripe webhook (`checkout.session.completed`, same endpoint as bookings) and the hourly job can each finish a membership. Emails are sent once.
- Member prices are $30 off every bookable package (`booking/catalog.js`). Paint correction is quoted by hand, so apply the $30 in the quote.

### Royal Club account

- Signed-in customers open **My account** from the booking page header: email, membership status, renewal or end date, **Manage membership** and **Log out**.
- **Manage membership** opens Stripe's customer portal (`/api/account/portal`), where members update their card, see receipts or cancel renewal. Before launch, open Stripe Dashboard → Settings → Billing → Customer portal in **live** mode and save it once. Turn off **Pause subscriptions** there: a paused plan still counts as active, so the member would keep the discount.
- A cancelled renewal keeps the discount until the paid year ends.

## Booking and pricing rules

- Package IDs remain stable. Visible order: Royal, Interior & Exterior, Interior, Ceramic, Paint Correction, Tire Swap.
- Paint Correction uses `/api/quotes`, skips membership/add-ons and does not reserve capacity.
- `booking/catalog.js` is shared by the browser/server. The server validates choices and recalculates prices.
- Each car has independent package, size, make/model and add-ons. Two cars receive $20 off each and share one address/date/slot. The $39 mobile fee is waived for two cars and for Royal Club members.
- Mobile service follows the appointment date: April 15 to November 20 every year (`mobileOn` in `booking/catalog.js`). It applies to bookings, custom times, rescheduling and paint correction quotes. Mobile dates can be booked ahead during winter.
- Regular detailing size extras remain $19 for trucks and $29 for 7–8-seat SUVs/vans. Ceramic extras: sedan/coupe $0, SUV $59, truck/van $99, boat starting at $599. Final boat price depends on size and is labelled as an estimate.
- Sedan/coupe seat/carpet treatment counters cap at four each. Other vehicles allow up to eight. Headlight and rim limits remain unchanged.
- Standard arrivals are at 9:30 AM, noon, 2 PM, 4 PM, and 6 PM daily in the America/Toronto time zone.
- Royal Club priority: evening (4 PM and 6 PM) and weekend arrivals are bookable by members any time, and by guests only up to 14 days ahead (`priorityWindowDays` in `booking/catalog.js`).
- Each standard slot holds two cars, including multi-car bookings. Atomic conditional writes enforce capacity. Past slots are excluded.
- Custom times are requests, explicitly subject to owner confirmation. They notify the owner and do not automatically consume standard capacity or promise availability.
- Club is CAD $15 + $1.95 HST, charged as a $16.95 annual subscription. Only verified payment or verified email sign-in to an active subscription enables discounts. Subscription status is checked again when booking. Booking email must match the verified member email.
- Idempotency keys prevent duplicate bookings on retries. If email fails, the request and reserved capacity are retained; retrying the same submission resends without reserving more cars. The interface reports failure instead of success. Inspect requests in the private `noble-production-requests` Blobs store and capacity in `noble-production-slots`. Releasing cancelled capacity currently requires removing its reservation ID from the slot record in Netlify Blobs.
- Owner emails include contact details, location, date/time, vehicles/packages, per-car add-ons, discounts, total and notes. Quote emails include paint concerns. Customer confirmation and reminder emails are included. SMS, calendar sync and an owner dashboard are not.

## Verification

- `npm test`: server/rules tests, including prices, validation, membership gating, email retry, quotes, concurrent capacity, priority times, pay now / card on file, Stripe webhook, abandoned holds, reschedule, cancel with refund and reminders. External providers are simulated.
- `npm run test:browser`: headless Microsoft Edge checks package order/advance, counters, payment gating, multi-car selection/totals, quotes, custom times and mobile overflow. API responses are simulated. Screenshots are in `test-results/`.
- `npm run build`: generate deployable public files.
- `npm run dev`: start Netlify Dev, downloading its CLI on first use. A plain static server can preview the interface but cannot process bookings.

References: [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/), [Stripe Checkout](https://docs.stripe.com/api/checkout/sessions/create), [Resend email API](https://resend.com/docs/api-reference/emails/send-email).
