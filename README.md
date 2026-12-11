# Mindful Natural Cleaning Service — website

A static website (plain HTML, CSS and JavaScript — no build step). Business
details are read live from a Google Sheet, so most updates never touch the code.

## Editing the website (admin page)

The private page `admin.html`
(https://mindfulnaturalcleaning.github.io/Services/admin.html) edits everything
the site reads from the sheet, without opening the sheet:

- **Business details:** name, phone number, motto, and the email address quote
  requests are sent to
- **Logo:** upload a new one or paste a link
- **Gallery:** upload photos of your work, put them in order, remove them. They
  show on the Gallery page (with a full-screen viewer) and the first six in a
  section on the home page. Both stay hidden until there is at least one photo.
- **Background pictures:** the first is behind the home page headline, the
  second is used on the other pages
- **Services** and **service areas:** add, rename, reorder or remove

Nothing changes on the site until **Save changes** is pressed; **Undo changes**
throws away anything not yet saved. After saving, the site shows the changes
within about 5 minutes (Google's delay in republishing the sheet).

Uploaded pictures are resized on the phone or computer first, then saved in a
Google Drive folder called **Website pictures** (made automatically in the
Drive of the account that owns the script) and shared as "anyone with the link
can view", which is what lets the website show them. Removing a picture on the
admin page takes it off the website but leaves the file in that folder.

The page asks for a passcode: `ADMIN_PASSCODE` in the script's Script
Properties, or the manager passcode if `ADMIN_PASSCODE` is not set. The same
lockout applies (10 wrong passcodes in 15 minutes locks it for 15 minutes). The
admin and manager pages link to each other from their top bars. Neither is
linked from the public site.

### Phone notifications for quote requests

Staff can get a notification on their phone the moment someone requests a
quote, the same way the Horses Tour site sends alerts. On the **Website
details** tab, **Turn on notifications for this phone** makes the phone ask
"Allow notifications?". After that, every quote request shows up as a
notification (name, service, type of space and area, never the customer's
phone or email), and tapping it opens the quote requests.

- Only someone signed in to the staff page can turn notifications on. Each
  phone turns them on for itself. **Lock** (or **Turn off for this phone**)
  stops them on that phone.
- **iPhone:** notifications only work from the Home Screen. In Safari tap
  Share > Add to Home Screen, open **Mindful Staff** from the Home Screen,
  sign in, then turn notifications on. **Android:** works straight from Chrome.
- **Send a test** sends a test to every phone with notifications on.
- **Each phone chooses its own notifications** (Save notification settings):
  new quote requests, inspection reminders and cleaning reminders can each be
  switched on or off, and reminders can come **the day before** at a chosen
  time, **the morning of** at a chosen time, and/or **shortly before** each
  visit (30 minutes to 3 hours). Day-before and morning reminders list all
  that day's visits in one notification; tapping a reminder opens the
  Calendar. Repeating jobs' later visits are included.
- Reminders are sent by `sendReminders`, which runs every 15 minutes. The
  script adds that schedule itself when a phone turns notifications on or
  saves its settings (it needs the permission from `authorizeAll`). If
  reminders don't arrive, run `setupReminders` once from the script editor.
- Phones are listed on the sheet's **Alert Phones** tab. Phones that stop
  accepting notifications are removed automatically. The quote email is still
  sent as before.

**One-time setup (Firebase, free).** Notifications go through Firebase Cloud
Messaging, which needs three Script Properties in this site's Google script.
The Horses Tour script already has all three, so the quickest way is to copy
them from its Script Properties. Or make a new Firebase project:

1. In the Firebase console (console.firebase.google.com) create a project, then
   **Project settings > General > Your apps > Add app > Web**. Copy the
   `firebaseConfig` block into the property `FIREBASE_WEB_CONFIG`.
2. **Project settings > Cloud Messaging > Web Push certificates > Generate key
   pair.** Copy the key pair into `FIREBASE_VAPID_KEY`.
3. **Project settings > Service accounts > Generate new private key.** Open the
   downloaded .json file and paste all of it into `FIREBASE_SERVICE_ACCOUNT`.
   Keep this one secret.
4. In the script editor, choose `authorizeAll` and click Run (approve what it
   asks), deploy a new version, then choose `sendTestAlert` and Run to check
   the settings.

If the page can't reach the Google script, it offers a **preview mode** that
keeps changes in that browser only. That is how the page works in a preview
copy of the site, where connections to Google are blocked.

## Updating the site from the Google Sheet

The sheet can still be edited directly. Edit the sheet and the site picks up the change the next time a page loads
(Google can take a few minutes to republish). One column per item:

| Column | What it controls |
| --- | --- |
| Business Name | Name shown across the site |
| Logo | Link to the logo image (top left and footer) |
| Email | Where quote requests and reviews are sent. Not displayed on the site |
| Number | Phone number shown across the site |
| Modo | Motto. The first sentence becomes the home page headline |
| Services | One service per row. Each gets a card and a section on the Services page |
| Areas of Operation | One area per row |
| Background Pictures | Image links, one per row. The first is the home page background, the second is used on inner pages. Stock photos are used while this is empty |
| Gallery Pictures | Image links, one per row. The Gallery tab appears once there is at least one |

Picture links can be direct image links, Imgur links, or Google Drive share
links (the file must be shared as "Anyone with the link").

Service descriptions are matched to service names by keyword in `js/site.js`
(`SERVICE_COPY`). A new service with no match gets a generic description.

## Managing quote requests (manager page)

Every quote request is emailed to the address in the Email column and saved in
the sheet's **Requests** tab. The manager handles them on the private page
`manager.html` (https://mindfulnaturalcleaning.github.io/Services/manager.html),
which is not linked from the public site. On a phone it can be added to the
home screen.

Each request moves through four tabs:

1. **New:** just arrived. The manager calls or emails the customer, then taps
   **Book inspection** (address, notes from the call, inspection date and time).
   **Skip to job** is for jobs quoted without a visit; **Close** turns it down.
2. **Inspections:** visits to see the place and give a quote, soonest first.
   After quoting, **Quote given** records the price and quote notes and books
   the cleaning date and length.
3. **Jobs:** booked cleanings, soonest first. Tick the box when the job is done.
   **Add a job** at the top adds one by hand (for example a customer who phoned);
   it goes straight into Jobs and no email is sent.
4. **Finished:** done jobs and closed requests, each of which can be reopened or
   deleted. Deleting removes the row from the sheet for good (it asks first);
   only finished and closed requests can be deleted.

**Overview** shows how the business is doing for a chosen period (this month, last
3 months, this year, all time, or since a date): money earned from finished jobs
(adding up their quotes), jobs finished, average job, the share of requests won,
work booked but not yet done, earnings by month, and the most common locations,
services, home or business, and how often. It is worked out on the page from the
same data, so it needs nothing extra in the script.

Inspections and jobs each have an **Add to calendar** button so the phone
reminds the manager: Apple's calendar on iPhone (with reminders a day and an hour
before), Google Calendar on Android, and both on a computer. Any request can be
edited or closed at any stage.

The page asks for a passcode, kept in the script's Project Settings › Script
Properties as `MANAGER_PASSCODE`. Change it there at any time; anyone signed in
on a device will be asked for the new one. After 10 wrong passcodes in 15
minutes the page locks for 15 minutes.

The Requests tab is the page's storage: it can be read in the sheet, but make
changes on the manager page. Don't rename its headings or reorder its columns.
If its formatting gets messed up, run `restyleRequestsTab` from the Apps Script
editor.

## Managing reviews

Reviews left on the website are saved as rows in the sheet's **Reviews** tab
(created automatically when the first review arrives). Each row has a **Show**
checkbox:

- A new review arrives with Show unticked, so it is hidden. No email is sent;
  check the Reviews tab for new rows. (Set `EMAIL_ON_NEW_REVIEW` to `true` in
  the script to get an email for each one.)
- Tick **Show** to display it on the website. Untick it to hide it again.
- Delete the row to remove the review for good.
- The text, name or rating can be edited in the sheet (for example to fix a typo).

Changes appear on the site the next time a page loads. The average rating and
review count on the site are calculated from the shown reviews only.

## The Google script (quotes, manager page, admin page and reviews)

A small Google Apps Script attached to the sheet emails and saves quote requests,
answers the manager and admin pages, saves uploaded pictures to Google Drive,
saves new reviews and supplies the shown reviews to the site. The email address is read on Google's side, so the website
never needs to display it.

One-time setup, done while signed in as the Google account that owns the sheet
(emails are sent from that account):

1. Open the back-end Google Sheet and choose Extensions › Apps Script.
2. Delete whatever is in the editor, paste in all of `tools/google-script.gs`,
   and save.
3. Click Deploy › New deployment. Choose type **Web app**, set "Execute as" to
   **Me** and "Who has access" to **Anyone**, then Deploy.
4. Approve the permissions Google asks for (access to the sheet, sending
   email as you, Google Drive for uploaded pictures, and connecting to an
   external service for phone notifications).
5. Copy the web app URL (it ends in `/exec`) into `scriptUrl` in `js/config.js`.
6. In Project Settings › Script Properties, add `MANAGER_PASSCODE` with the
   passcode for the manager page, and optionally `ADMIN_PASSCODE` for the admin
   page (without it, the admin page uses the manager passcode).

To update the script later: paste the new version over the old one, save, then
Deploy › Manage deployments › pencil icon › Version: **New version** › Deploy.
That keeps the same URL. "New deployment" would create a different URL. When
an update needs a new permission (Google Drive for pictures, or connecting to
an external service for phone notifications), it has to be approved once: open
the script editor, choose `authorizeAll` from the function list, click Run,
and approve what it asks for.

Changing the email only means editing the sheet. Google allows about 100 emails
a day on a free account. If `scriptUrl` is blank, both forms open the visitor's
email app instead.

## Files

- `index.html`, `services.html`, `about.html`, `areas.html`, `gallery.html`,
  `reviews.html`, `quote.html` — the public pages
- `manager.html`, `js/manager.js` — the private manager page
- `admin.html`, `js/admin.js` — the private admin page for editing the website.
  The staff pages load their CSS and scripts with `?v=<date>`; change that
  number in `admin.html` and `manager.html` whenever those files change, so
  phones fetch the new code straight away instead of a saved copy
- `alerts-sw.js` — shows phone notifications for quote requests
- `img/` — the logo and stock background photos, used until the sheet's own load
- `css/styles.css` — all styling (colors are defined at the top)
- `js/config.js` — sheet link and form settings
- `js/site.js` — loads the sheet and builds the header, footer and lists
- `tools/google-script.gs` — the Apps Script for quotes, the manager page and reviews (runs in
  Google, not on the site)
- `tools/serve.js` — local preview server

## Previewing locally

Run `npm run dev` and open http://localhost:4173 (requires Node.js; nothing to
install). Opening the HTML files directly also works.
