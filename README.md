# Ember Restaurant POS

A restaurant branch-service foundation with cashier, kitchen and management screens. Requires Node.js 24.12 or newer. Built-in SQLite is experimental in Node 24.12; production runtime selection remains a release task.

## Run

```sh
npm ci
npm start
```

Open http://localhost:3000 and create the restaurant owner account from the server computer. There are no default credentials. The digital menu board is at http://localhost:3000/?display=1 and operations at http://localhost:3000/operations.html.

## Persistent storage for a single demo service

With no database URL, the server uses the local SQLite file in DATA_DIR. On Render Free this file can disappear on restart. For durable storage use a dedicated PostgreSQL database for this installation.

1. Before changing the live service, preserve any existing records. A new Render deployment cannot read the previous instance's temporary SQLite file. Do not deploy while the only copy of important records is on that instance.
2. Set DATABASE_URL privately to the PostgreSQL connection URI. Use the same database and branch for subsequent deployments. Set REQUIRE_POSTGRES=1 so a missing URL stops startup. Remote connections require verified TLS.
3. If you have an existing current-version SQLite database to import, stop writes and use a consistent backup. On the machine holding the backup, set DATABASE_URL securely and run `node server.js --import-sqlite path/to/ember.sqlite` before the first hosted startup. The import reads the source without modifying it and refuses to replace an initialized target. It includes staff accounts and sessions. Never publish the backup or connection string.
4. For a new empty hosted demo, configure the initial owner using DEMO_BOOTSTRAP and INITIAL_* as described below. Keep Load demo data unused for manual entry. After startup verify the PostgreSQL connection log, sign in, save a test record and check it again after restarting. Back up PostgreSQL separately.

PostgreSQL holds the durable records in alyana_records and a commit revision in alyana_state. SQLite runs the POS queries on an in-memory working copy. A write waits for PostgreSQL confirmation. If the commit fails or another instance writes a newer revision, the service stops accepting changes and exits to reload. Use one instance only. Pause traffic during deploys. The entire dataset including menu images must fit in memory, and remote writes block the server while waiting for confirmation. This design targets small demos. It does not provide offline operation or multiple concurrent server replicas.

To run the PostgreSQL integration tests, set POS_TEST_DATABASE_URL to an isolated local test database with permission to create schemas and run `npm test`.

## Menu and orders

Sign in as owner, click **Manage menu** (or **Operations → Menu**), and complete **Add menu item**. Enter the item name, choose or type a category, enter the PKR price, optionally add a description and badge, then select availability and submit. Use the Deals category for combos. Optionally upload a JPG, PNG or WebP image up to 2 MB and review its preview before saving. Photos are stored in SQLite with the menu and appear in the POS, cart, and digital menu board. New dishes without photos use a local neutral illustration. Uploaded images on Render Free are temporary and are lost with the ephemeral database. Owners can also change prices and availability in the menu table.

Cashiers can type whole quantities from 1–999, use the plus/minus buttons, or click **Remove** on an unsubmitted order line. Enter or leaving the quantity box applies the value and updates totals. These controls do not void finalized sales.

Owners can create cashier/kitchen accounts, configure a demonstration tax rate, and view sales and audit records. Kitchen staff see the live ticket queue. Orders and staff are stored in `data/ember.sqlite`, outside the web root. Browser storage contains only draft-order information, not the sales ledger. Old prototype browser-only orders are not imported.

## Status and deployment

For a disposable Render Free review demo, set `DEMO_BOOTSTRAP=1` and configure `INITIAL_RESTAURANT`, `INITIAL_NAME`, `INITIAL_EMAIL`, and `INITIAL_PASSWORD` in Render environment variables. The password must contain 12–200 characters. Startup creates the owner and sample menu only when the database has no accounts; it never resets an existing password. Missing or invalid setup values stop startup rather than expose incomplete setup. Keep these environment variables for the life of the free demo so the account can be recreated after the ephemeral database is lost. Do not commit their values. Set `HOST=0.0.0.0`, `COOKIE_SECURE=1`, and `DATA_DIR=/tmp/ember-data`; let Render supply `PORT`. The data directory is temporary, not a persistent disk. This mode does not make data durable or provide cloud synchronization.

This is **not yet a commercial release**. The agreed target is a Pakistan-focused cloud subscription with offline branch operation. See `PRODUCT.md` for the architecture, feature status and release gates. Cloud sync, subscriptions, inventory, table-check management, shifts, refunds, fiscal integration and direct printer integration remain unimplemented. Payments are recorded manually; cards are not processed. Browser printing produces an internal sales receipt, not a verified fiscal invoice. Sample photography loads from Unsplash and fonts from Google Fonts; local asset storage is required for fully offline displays.

Runtime configuration: `PORT` (3000), `HOST` (127.0.0.1), `DATA_DIR` (`data`), `COOKIE_SECURE` (`1` behind HTTPS). Keep the service on loopback during development. Production LAN/cloud deployment needs HTTPS and hardened service management. Complete initial setup before exposing the service through a proxy. Do not publish the database or copy a live SQLite main file without accounting for its WAL; use a consistent backup procedure.

Run `npm test` for calculation, persistence, authorization, menu creation, quantity validation, order idempotency, tenant scoping and HTTP tests. Payable amounts are computed on the server in integer paisa. The original pure model calculation remains only as a prototype regression test.


## Inventory, staffing and attendance

Owners can open **Operations > Inventory** to add stock items with units and low-stock thresholds. Receive stock, record usage/wastage, or enter a physical count with a reason. History records the staff member, change and balance; physical counts reject stale balances and repeated movement requests do not apply twice. Owners can link ingredients in **Menu → Edit → Recipe per serving**. Enter quantities in inventory units (150 g = 0.15 kg). Empty recipes do not affect stock. POS orders deduct immediately, including unpaid orders. Customer requests deduct on acceptance. Insufficient stock blocks the order. Edits return removed portions using their recorded quantities and deduct additions using current recipes. Record waste separately for discarded food. Payment does not deduct again.

Demo stock links to 13 default items on load or restart. These are sample portions using available demo ingredients. Review each recipe before use. Chocolate Brownie has no matching demo ingredients and remains unlinked.

**Operations > Staffing** maintains names, job titles, optional phone numbers and active status for employees, including workers without a POS login. Existing POS accounts receive linked employee profiles automatically. **Staff accounts** still manages sign-in creation separately; marking a profile inactive does not revoke its POS login.

**Attendance** is available to every signed-in user from the POS header. Staff see and clock only their own profile; owners can clock the team, including employees without logins. One open session per employee is enforced. Owners must clock someone out before deactivating their profile. Reports filter up to 93 days, clip overnight sessions to Pakistan date boundaries, show gross elapsed time, and export CSV. They do not calculate breaks, payroll, lateness, absence, leave or scheduled shifts. Existing records are not retroactively editable through this UI.

Inventory, employee and attendance records use the same SQLite database. On Render Free, these records are temporary and are lost if the database is cleared. Browser visual verification of these new modules is pending; automated tests cover API permissions, precision, duplicate stock requests and attendance transitions/date boundaries.


## Order now, pay later

All service types (dine-in, takeaway and delivery) support **Send to kitchen · Pay later**. Confirming places an unpaid order in the kitchen immediately. Later, open **Orders > Unpaid**, identify the table/customer or order number, select **Collect payment**, choose cash or external card, and confirm receipt of the full amount. **Pay now** remains available when placing a new order.

Kitchen status and payment status are independent: an order can be prepared, ready or served while still unpaid. Settling it updates the same order and never creates another kitchen ticket. Prices and tax stay as recorded at placement. Unpaid orders remain accessible even after more than 200 subsequent orders. Print bill labels unpaid orders clearly; paid orders show the payment method and time. Reports include collected payments grouped by payment date in Pakistan time, excluding unpaid bills. Existing paid records migrate automatically without being reset to unpaid.

Payments remain manually recorded, not processed by a gateway. Partial payments and refunds are not part of this workflow. Automated tests cover all service types, duplicate payment attempts, migration, report timing and permissions; browser visual verification of this workflow is pending.

### Edit an unpaid order

Open **Orders & payments → Unpaid → Collect payment → Edit order**. Add or remove items, type quantities, and change the table/customer or kitchen note, then choose **Save and return to payment**. This works for dine-in, takeaway and delivery. Existing items keep their original prices and the order retains its tax rate; added items use current menu prices. At least one item must remain.

Item or note changes return the same ticket to the kitchen queue with a change summary. Communicate changes to staff if preparation has started. Edits are audited, paid orders cannot be edited, and stale payment or kitchen actions are rejected until refreshed. Automated coverage includes edits, permissions, price preservation, concurrent revisions and settlement; browser visual verification remains pending.

## Customer table ordering and WhatsApp bot

Install dependencies with `npm ci` before starting. Render **Build Command** must now be `npm ci`; **Start Command** stays `npm start`.

### Table QR ordering

1. Set `PUBLIC_BASE_URL` in Render to the full deployed HTTPS URL (for example `https://your-pos.onrender.com`), then redeploy.
2. Open **Operations → Customer orders** as owner. Create a table with a label such as **Table 04**.
3. Use **Print table cards**, or open its QR image. Test each printed code on a phone before placing it on the table.
4. Customers scan without signing in, select quantities, add notes, and send a request. The table is assigned by the server; customers cannot select another table by editing the submitted JSON.
5. Owners/cashiers open **Customer orders**, click **Refresh requests**, verify the request and **Accept and send to kitchen** or **Reject**. Acceptance creates one unpaid POS order. Collect payment through the existing POS flow later.

A table link is shareable, not proof that the customer is physically present. Staff acceptance is required. Disable a code to invalidate printed/shared copies. Public menus expose only available products and their restaurant's images, not staff accounts or other orders. Requests have a rate limit and a pending-queue limit. Public request retries and staff acceptance are idempotent. If prices or availability change before acceptance, reject the request and ask the customer to resubmit with the updated menu.

### Automated WhatsApp bot setup

This is a Cloud API bot with local commands and optional Gemini language understanding (see below), not a wa.me link. One business phone number is mapped to one restaurant per deployment. No live Meta account is configured by the code change.

Configure these variables privately in Render (never commit tokens):

| Variable | Value |
| --- | --- |
| `WHATSAPP_RESTAURANT_ID` | Restaurant ID shown in **Customer orders** |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta Cloud API business phone number ID, not the phone number itself |
| `WHATSAPP_ACCESS_TOKEN` | Valid server-side access token authorized to send messages for that phone number |
| `WHATSAPP_APP_SECRET` | Meta app secret used to verify webhook signatures |
| `WHATSAPP_VERIFY_TOKEN` | A long random secret you choose and enter identically in Meta webhook setup |
| `WHATSAPP_API_VERSION` | Supported Graph API version selected for your Meta app, in `vNN.N` format |

In your Meta app's WhatsApp configuration, set the HTTPS callback to `https://YOUR-HOST/webhooks/whatsapp`, use your verification token, and subscribe to **messages** events. Follow Meta's account and phone-number onboarding requirements. The endpoint verifies the challenge and checks signed event bodies before processing them. Setup reference: [Meta's webhook verification documentation](https://whatsapp.github.io/WhatsApp-Nodejs-SDK/api-reference/webhooks/start/).

Test with the allowed recipient/test number in your Meta account before enabling your business number:

```text
MENU
ORDER 1x2, 3x1 | Delivery | Ali | Full delivery address
CONFIRM
STATUS 1
```

Use actual item IDs returned by `MENU`. `MENU 2` shows the next page. Use `Takeaway` for pickup, or `Dine-in` and include the table in the last field. The bot quotes the total including tax; `CONFIRM` submits a staff-review request, and `CANCEL` clears the draft. Drafts expire after 30 minutes. `STATUS <request number>` checks acceptance only for requests belonging to that sender. Accepted requests become unpaid POS orders; staff can edit and collect payment as usual. Accepted takeaway/delivery orders now send progress updates when the customer has opted in and WhatsApp is configured. Customers can also use STATUS or their tracking link. Rejected requests are visible on the tracking page; staff should follow up when needed.

Inbound message IDs and replies are stored for retry handling. A failed Meta send returns an error so webhook delivery can retry without duplicating the order request. In the rare case Meta accepts a reply but the network loses the response, a reply may appear twice; the order request remains deduplicated. Promotional messages, payment processing and multiple WhatsApp business-number routing are not implemented. Order-status templates and optional language interpretation are described below.

**Review-demo limitation:** the existing Render Free `/tmp` database is ephemeral. A reset loses table links, requests, message deduplication, and orders; old printed QR codes stop working. Use durable storage before using this with real restaurant customers. The automated tests cover the local API and mocked Meta delivery; actual phone scanning and live Meta delivery still need verification. Browser automation timed out during this change.


## POS alerts, order tracking and staff chat

- The **Customer requests** panel appears on the POS and operations screens for owners/cashiers. It checks for new QR/WhatsApp requests and staff-chat activity every 5 seconds. Open it to accept or reject an order without leaving the till. **Enable sound** activates a short alert in that browser tab; it is optional and does not enable operating-system push notifications. Alerts require the POS page to remain open and connected.
- Takeaway/delivery checkout now includes an optional international customer phone number and a checkbox confirming the customer's permission for WhatsApp progress messages. Use `+923001234567`, not a local `0300...` number. Orders can still be placed without a phone or WhatsApp consent.
- Order history includes **Customer tracking** and **Copy tracking link**. Give the link to customers who do not use WhatsApp. QR customers get **View live order progress** after submitting. Tracking pages refresh every 5 seconds, display staff acceptance and subsequent progress, and do not reveal customer names, phone numbers, addresses, or notes. Treat tracking URLs as private links.
- Takeaway: accepted → preparing → ready for pickup → collected. Delivery: accepted → preparing → ready → out for delivery → delivered. Kitchen staff advance preparation; owners/cashiers can mark dispatch, collection, or delivery from order history. Updating a submitted order records an additional update event; payment recording is also shown. All stages are staff-entered, not GPS tracking.
- The WhatsApp bot's first reply identifies it as automated and explains **HUMAN**. HUMAN, PERSON, AGENT, STAFF or "talk to a person" opens a staff request and pauses automated ordering replies. Subsequent messages appear in **Operations → WhatsApp inbox**. Staff select the customer, read the transcript and reply in the same WhatsApp conversation. Refresh the selected conversation to see new text; the global alert panel signals new messages. The customer can send **BOT**, or staff can select **End staff chat and resume bot**. Customers are told staff will respond when available, not that someone has instantly joined.
- **STOP** disables automated progress updates for that WhatsApp sender. **UPDATES** allows them again for eligible orders. Staff messages are restricted to the customer reply window. The inbox shows queued, blocked, retrying, failed, sent, delivered and read message states; sent means Meta accepted the API request, not proof of delivery. Delivery/read require Meta status webhooks. Staff can retry a failed or blocked send after fixing its cause.

### Additional WhatsApp settings

The existing Meta credentials still apply. Set `PUBLIC_BASE_URL` to the public HTTPS POS address so messages contain usable tracking links. WhatsApp remains disabled until configured; the POS alerts and tracking pages work independently.

Within 24 hours of the customer's last WhatsApp message, the system sends plain-text progress updates. To initiate updates for a POS customer who has not messaged the business, or to send after that window closes, create an approved **utility order-status template** in Meta with three body parameters in this order:

```text
Your order {{1}}: {{2}}. Track your order: {{3}}
```

Set:

| Variable | Value |
| --- | --- |
| `WHATSAPP_STATUS_TEMPLATE` | Exact approved Meta template name |
| `WHATSAPP_TEMPLATE_LANGUAGE` | Exact language code of that template, such as `en` if approved in that language |

Use a body-only template matching those three placeholders; arbitrary template layouts are not supported. The app cannot approve templates or guarantee delivery. If credentials/template/reply-window requirements are missing, messages remain **blocked** with a reason in the staff inbox. Unconfigured WhatsApp never blocks accepting, preparing or settling an order. See [WhatsApp's customer-service window and template rules](https://business.whatsapp.com/policy).

Events and retry state are stored in SQLite. Sends retry up to five attempts with backoff; later updates for the same order wait behind an earlier failed update to retain sequence. Staff can retry after correcting the problem. Ambiguous network failures can still result in a duplicate WhatsApp message, but cannot duplicate the POS order. The worker runs every 5 seconds while the server is running, and is intended for one server process per database. The existing Render Free ephemeral-storage limitation still applies to events and conversations, and sleeping servers cannot deliver updates until they wake.

Validation: 52 automated tests pass, including delivery sequencing, human handoff, tenant permissions, opt-in/STOP, reply windows/templates, retry handling, provider status receipts and public tracking privacy. Native browser verification was attempted but the computer-use tool could not reliably identify the browser URL and stopped. Live Meta delivery remains unverified until the restaurant connects its WhatsApp account.


## Optional English and Roman Urdu language understanding

The WhatsApp bot can use **Gemini 3.5 Flash-Lite** to interpret text such as `menu dikhao`, `kisi banday se baat karni hai`, and `mujhe do classic smash chahiye`. It can collect missing order details over several messages. It uses a validated structured interpretation, not a model-written customer reply. The POS supplies menu prices, computes totals, checks availability, and asks for literal **CONFIRM** before creating a staff-review request. Natural-language confirmations such as `haan theek hai` prompt the customer to review the bill and type CONFIRM; they never submit automatically. Submitted orders still require staff acceptance.

Google currently lists a free API tier for Gemini 3.5 Flash-Lite. Availability and quotas depend on the project/account and can change; this is not unlimited free production hosting. Use a project eligible for the free tier and check its billing/quota settings. The app does not enable paid billing or switch to a paid fallback. A billed API key may incur charges even though the selected model has a free tier. Sources: [Google pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite), [model documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite).

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). Keep it private.
2. Add these Render environment variables, then save and deploy:

| Variable | Value |
| --- | --- |
| `WHATSAPP_LLM_ENABLED` | `1` |
| `GEMINI_API_KEY` | Your private Google AI Studio API key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `WHATSAPP_LLM_DAILY_LIMIT` | `100` (optional local cap; default 100 calls per restaurant per UTC day) |

3. **Operations → Customer orders** displays `English / Roman Urdu assistant: Gemini configured (live test required)`. This indicates settings are present, not that the key has been verified.
4. Test `menu dikhao`, then `mujhe do classic smash chahiye` (use an actual menu item). Reply to the service/name/address questions, review the complete quote, and send CONFIRM only if correct. Test `kisi banday se baat karni hai` to verify staff handoff. Test with fictional customer details first.

Data use: enabling this feature sends the current customer text, a limited menu list, and any current structured order draft to Google. Sender phone metadata, staff conversations, order history, prices and API secrets are not included in the prompt. Obvious phone numbers/emails in text are redacted, but this is **not anonymization**: customer names, addresses and other personal details can still be present. Google says free-tier inputs/outputs may be used to improve its products. Review the provider terms and your customer-data requirements before enabling it for real customers; do not send confidential or sensitive information to the free service. The welcome message discloses cloud-AI interpretation when enabled. [Google data-use terms](https://ai.google.dev/gemini-api/terms)

Explicit MENU, HUMAN, CONFIRM, CANCEL, STOP, UPDATES and structured ORDER commands bypass the model. Active human conversations never reach it. Requests time out after 6 seconds; malformed results, unavailable models, quotas and provider failures fall back to local commands. Interpretations are cached by inbound message ID to avoid duplicate calls when a webhook retries. Each phone is limited to eight interpretation attempts per minute; the optional daily cap is separate from Google's quota. The menu context is limited to the first 150 available items and each interpreted order to 20 distinct items. Unknown or ambiguous dishes require clarification; special preparation/allergy requests are directed to staff by the interpreter instructions and need human verification. This is not a general-purpose AI support assistant.

Set `WHATSAPP_LLM_ENABLED=0` to disable the interpreter without disabling WhatsApp. Tests mock Gemini responses and verify server-side guards, multi-turn state, handoff, fallback and idempotency. Actual Roman Urdu accuracy, latency and provider access must be tested with your API key; no live LLM call was made during implementation.


### Tracking screen and POS WhatsApp shortcut

The customer tracking page now includes a responsive progress timeline, service-specific stages, payment/total summary and expandable activity history. Waiting and declined requests have distinct messages. It retains the last received order when disconnected, labels updates as paused, and offers manual refresh alongside automatic updates. No delivery-time estimate or GPS location is invented.

The POS has a floating WhatsApp shortcut for owners/cashiers. It opens **Operations → WhatsApp inbox** in a separate tab, keeping the current cart intact. Its badge counts active staff conversations (not unread messages) using the existing notification poll. The button opens the POS staff inbox, not the personal WhatsApp app, and is not shown on the customer menu display or kitchen-only screen.

Validation: desktop and 390-pixel mobile tracking layouts checked in headless Chrome; no mobile horizontal overflow. The connection-loss/recovery states retain the existing order. The existing 62 automated tests pass.


## Restaurant website template

A customer-facing storefront is available alongside the POS, with no new build command or API keys. The POS stays at `/`; restaurant sites use `/shop/<slug>`.

1. Deploy the updated server and public files using the existing Render configuration.
2. Sign in as the restaurant owner and select **Website** in the dashboard header, or open `/website-admin.html`.
3. Choose a unique website slug, colour palette (clay, forest or plum), headline, story and featured menu photo. The restaurant name comes from POS Settings.
4. Add the real address, phone, opening-hours text and delivery areas. Enable pickup and/or delivery.
5. Enable the public website and save. Use **View website** to open and share the resulting `/shop/<slug>` URL.

Websites are disabled by default. Menu names, categories, prices, availability, tags and uploaded images come from the restaurant's POS menu; there is no second catalog to maintain. New page loads read the current menu and the server verifies prices and availability again on submission. The storefront supports category/search filters, product details, an editable cart with typed quantities, local Pakistani phone normalization, delivery-area checks, optional WhatsApp tracking consent, idempotent order requests and private tracking links. The last tracking link is saved in that browser. Menu photos must be the restaurant's own or appropriately licensed.

Website requests appear as **Website** in **Customer orders** and existing POS notifications. Staff accept/reject them; accepted requests become unpaid kitchen orders and use existing progress tracking. WhatsApp updates require the existing WhatsApp configuration. No payment gateway is included: payment is due on delivery or pickup. Delivery has no additional fee in this version. Hours are display text, not an automatic opening schedule; disable the website when unable to accept requests. Disabled sites reject public menu/image access and new requests, while existing private order tracking remains available.

The owner can configure one storefront per restaurant. All configuration, menu images and requests are scoped to that restaurant. Configuration changes appear in Audit. Custom-domain mapping, multi-branch routing, delivery fees and online card payments are not part of this version. Website settings use the same SQLite database as the POS and need the same persistent hosting/backup arrangements.

Website WhatsApp shortcut: in **Website → Ordering & contact**, set the optional **WhatsApp number** to the restaurant’s WhatsApp Business/bot number. Pakistani `03xx` numbers are normalised to `923xx`. The floating button opens that chat in a new tab and sits above the bag bar on mobile. Leave the number blank to hide the button; no WhatsApp API credentials are needed just to open a chat.

### Demo operations data

Owners can open **Settings → Load demo data** to add 12 labelled demo stock items, 24 stock movements, six staff profiles and seven days of attendance history. Three demo employees start clocked in. This runs once per restaurant and leaves existing records unchanged; it creates no login accounts, sales or customer messages. The live Render database is separate from a local database, so load the dataset from the deployed dashboard after deploying this feature. Choose a date range covering the past week in Attendance to see historical shifts.

### Purchases, suppliers and expenses

Owners can enter a supplier invoice under **Finance → Purchases**. Add each stock item once, using its inventory unit and the PKR price per unit. For new items received on this invoice, create the inventory item with zero opening quantity first. Saving receives stock immediately. Do not also record a manual receipt. Use the same supplier name for future invoices and a distinct reference for each invoice.

**Suppliers** shows all-time balances. Record later payments against the relevant invoice. Entries document payments already made and do not initiate a transfer. **Expenses** records paid operating costs, such as wages, rent, and electricity. Monthly totals use payment dates and include supplier payouts separately from operating expenses. Outstanding invoices are excluded from paid totals. Existing stock movements have no inferred purchase costs.

### Windows counter receipts

Automatic printing is off by default. It is for one Windows counter per restaurant. The kitchen stays screen-only. Install the thermal printer's Windows driver and select 80 mm receipt roll paper with the desired cut and feed settings. Check the Windows test page first.

1. As owner, open **Settings → Counter printer** on the counter PC. Download the Windows helper and choose **Enable automatic printing**. Copy the private printer key before leaving Settings.
2. Use Windows PowerShell to run the downloaded AlyanaCounter.ps1 script. If Windows marks the download as blocked, review the script and use its file Properties → Unblock if available. Follow your Windows administrator's execution policy. Enter the POS origin shown in Settings, choose the printer by number and paste the key. The helper requires HTTPS except on localhost.
3. Leave the helper running, minimized if preferred. Wait for **Helper online** and click **Print test receipt**. This does not create a sale. Reopen the script after Windows restarts. Configuration is stored in the current user's LocalAppData as AlyanaCounter.xml with the key protected by Windows. Run the script with -Setup to change the printer or pair again.
4. Every newly paid order goes to this counter, including later payments. Unpaid bills remain manual under Orders. Do not also print the receipt manually unless a copy is needed. Submitted means Windows accepted the job, not that paper came out. Check Settings and the Windows queue for paper or connection issues. Jobs waiting over 15 minutes expire. Failed or unconfirmed jobs are not automatically replayed. Use **Orders → Receipt → Print receipt** for a manual copy after checking the printer.
5. To disconnect a PC, disable printing or replace its key. This cancels waiting jobs. Already submitted jobs must be handled through Windows. The printer key can read and acknowledge queued receipts. Keep it private.
