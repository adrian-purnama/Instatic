# OurSolution Booking

Visitors book a table, a room, a court or a chair on **a map of your place**. By
the hour or by the night, free or with a down payment into **your own Midtrans
account**, in rupiah.

Nothing is forced. Without payments you need no Midtrans account, visitors do
not need an account on your site, and you choose per place how it is booked.

- [Tutorial](#tutorial): from nothing to your first booking
- [Every choice of a place](#every-choice-of-a-place)
- [Examples](#examples): a café, a restaurant, a homestay, a court
- [Running the day](#running-the-day): the live map and the timers
- [Handling bookings](#handling-bookings)
- [Your pages](#your-pages): the attributes, with pieces to copy
- [How it works](#how-it-works): holding, paying, cancelling
- [Questions and problems](#questions-and-problems)

## Tutorial

### 1. Install it

1. Open **Plugins**, upload `booking.plugin.zip` and approve it.
2. The window with keys that opens is only for payments. No down payments? Close
   it and leave it empty.

**Booking** is now in the menu. Its screen lists what is still missing.

### 2. Draw your place

Open **Booking → Places**.

1. **Add a place** puts the first table on the map. Drag it where it stands, and
   pull the round handle to make it bigger. Arrow keys move it too, and with
   Shift they resize it.
2. Give it a name, such as *Table 1*, and say how many people fit.
3. **Add a place** again copies the last one and counts on: *Table 2*, *Table 3*.
4. **Add a sign** draws things nobody books, such as the door, the bar or a wall.
5. **Add an area** makes another map: a terrace, a second floor, the rooms.
6. **Save the map.** Visitors see it at once.

### 3. Say how it is booked

Click a place. Choose **By time** or **By night**, how long, and what it costs.
Changed one table and want the same for the rest? **Use these choices for the
whole area** copies everything except the names and the spots.

### 4. Set your hours

Under **Booking → Settings**: your opening hours, closed days and time zone. For
places by night you see check-in and check-out times instead. Open past midnight?
Set the closing time to 02:00 and it counts as the next day.

### 5. Make two pages

1. On the page where people book, put an empty box:
   `<div data-booking></div>`
2. On a second page, for one booking:
   `<div data-booking-view></div>`
3. Choose both pages under **Booking → Settings → Pages**.
4. **Publish the site.** Do this after every update of the plugin too.

The boxes fill themselves with the map, the form and the texts. To design them
yourself, see [Your pages](#your-pages).

### 6. Take a down payment (optional)

1. In your Midtrans dashboard, open **Settings → Access Keys**.
2. In your site, open **Plugins → OurSolution Booking → Settings**.

| Field | What to enter |
|---|---|
| Payments | **Test** first. Switch to **Live** when a test booking works |
| Server Key | The Server Key of that mode. Secret |
| Signature Secret Key | Only if your dashboard shows a separate one. Otherwise leave it empty |
| Client Key | Optional. With it, visitors pay in a window on your own page. Without it, they go to the Midtrans page and come back |

3. In **Booking → Places**, click a place and set **Paid when booking** to a down
   payment or the full price.
4. In **Booking → Settings → Payments**, enter your own email address under **Who
   can make test payments**.

The Online Store plugin can use the same Midtrans account and the same keys. The
two keep out of each other's way.

### 7. Book it yourself

1. Open your booking page and pick a place. For a test payment, use an email
   address from step 6.
2. Pay with [Midtrans' test cards or simulator](https://docs.midtrans.com/docs/testing-payment-on-sandbox).
3. The booking shows as confirmed, and both emails arrive.

Then switch to **Live** and enter your real keys.

## Every choice of a place

| Choice | What it does |
|---|---|
| **Most people** | A larger group cannot pick it. Empty: people are not counted |
| **Visitors can book it** | Off hides it from visitors. You can still use it yourself |
| **Booked** | *By time* or *by night* |
| **Shortest, Longest** | How long a visit can be |
| **Start every** | How far the start times are apart: every 30 minutes, every hour |
| **Clean-up after** | Minutes kept free behind every booking |
| **Fewest, Most nights** | The same, for places by night |
| **Price** | Per hour or per booking; by night it is per night. Empty: no price is shown |
| **Paid when booking** | Nothing, a down payment, or everything |
| **Down payment** | A fixed amount, or a percentage of the price |
| **I say yes to each booking first** | For places without a payment: the visitor waits for your answer |

A place is what one visitor has for themselves. For a barber or a clinic, make
every chair or every doctor a place.

## Examples

**A café with tables.** By time, 1 to 3 hours, start every 30 minutes, no price,
nothing paid. Bookings are confirmed at once.

**A restaurant with a VIP room.** The tables as above. The room: Rp150.000 per
hour, clean-up 30 minutes, a down payment of 50%. The rest is paid at the table.

**A homestay.** By night, 1 to 14 nights, Rp450.000, everything paid when
booking. One guest can arrive on the day another leaves.

**A futsal court or PlayStation rental.** By time, start every hour, a price per
hour. Use the live map to start the clock, and add time when they want more.

**A studio that picks its clients.** Turn on *I say yes to each booking first*.
The time is kept free until you answer.

## Running the day

**Booking → Now** is the map, live.

| Colour | Meaning |
|---|---|
| Green | Free |
| Orange | Booked soon |
| Purple | A visitor is paying right now |
| Blue | In use, with the time that is left |
| Red | The time is up, with how long ago |

Click a place to:

- **Start now**, for someone at the door. You choose how long.
- **They are here**, when someone who booked arrives. Early is fine if the place is
  free.
- Add **30 minutes** or **1 hour**. This is refused when someone else has booked
  the place after it. With a price per hour, the total goes up along with it.
- **End now**, which opens the rest of the time for others.
- **Did not come**, which also opens the place.
- **Add a booking** for someone who called. Your opening hours do not stop you;
  other bookings do.

The visitor sees the same clock on their own booking page. A visit nobody ends is
closed after 12 hours.

## Handling bookings

**Booking → Bookings** has the list, a search, and an export for a spreadsheet.
*Needs you* means a payment does not fit the booking:

| What happened | What you can do |
|---|---|
| Paid after the time was up, and the place went to someone else | Agree on another time, or return the money |
| Another amount was paid than was asked | Confirm it, or return the money |
| Paid after it was cancelled | Confirm it if the place is still free, or return the money |

**The plugin never returns money by itself.** Refund in Midtrans; the booking then
changes by itself. Returned it another way? Choose **I returned the
money**.

A test booking has *Test* in front of its status.

**Emails.** Visitors get a confirmation, an answer to a request, a cancellation
and, if you want, a reminder. You get one for each new or cancelled booking. The
wording is under **Email → Templates**. Your site needs a working email
connection.

## Your pages

An empty box gets the standard pieces. Put your own HTML inside a box and the
plugin fills in yours instead. Its own styling is weaker than any rule of your
site, so your CSS always wins. Three colours are variables:

```css
[data-booking] { --booking-free: #15803d; --booking-taken: #9ca3af; --booking-chosen: #b45309 }
```

| Box | For |
|---|---|
| `data-booking` | The map and the form |
| `data-booking="Kamar 1"` | One place, by its name, without a map. For a room's own page |
| `data-booking-view` | One booking, with its clock, payment and cancel button |
| `data-booking-mine` | The bookings of the member who is signed in |

### Pieces to copy

**The booking page**

```html
<section data-booking>
  <div data-booking-kinds>
    <button type="button" data-booking-kind="time">Meja</button>
    <button type="button" data-booking-kind="night">Kamar</button>
  </div>
  <label>Tanggal <input type="date" data-booking-input="date"></label>
  <label>Mulai <select data-booking-input="start"></select></label>
  <label>Durasi <select data-booking-input="length"></select></label>
  <label>Check-in <input type="date" data-booking-input="from"></label>
  <label>Check-out <input type="date" data-booking-input="to"></label>
  <label>Orang <input type="number" min="1" data-booking-input="people"></label>

  <div data-booking-areas><button type="button" data-booking-area></button></div>
  <div data-booking-map></div>

  <div data-booking-choice>
    <h3 data-booking-field="place"></h3>
    <p data-booking-field="when"></p>
    <dl>
      <div><dt>Harga</dt><dd data-booking-field="total"></dd></div>
      <div><dt>Bayar sekarang</dt><dd data-booking-field="due"></dd></div>
    </dl>
  </div>

  <a data-booking-login href="#">Masuk untuk memesan</a>
  <form data-booking-form>
    <label>Nama <input data-booking-input="name"></label>
    <label>Email <input type="email" data-booking-input="email"></label>
    <label>Nomor HP <input type="tel" data-booking-input="phone"></label>
    <label>Catatan <textarea data-booking-input="note"></textarea></label>
    <button type="submit" data-booking-submit></button>
  </form>
  <p role="status" data-booking-message></p>
</section>
```

Leave out nothing people need: a visitor who cannot fill in their phone number
cannot book when you made it required. Boxes that do not apply hide themselves,
together with the `<label>` around them.

**One booking**

```html
<section data-booking-view>
  <div data-booking-details>
    <p data-booking-field="status"></p>
    <h2 data-booking-field="place"></h2>
    <p data-booking-field="when"></p>
    <p data-booking-timer><span data-booking-field="timerLabel"></span> <b data-booking-field="timer"></b></p>
    <a data-booking-pay href="#">Bayar sekarang</a>
    <button type="button" data-booking-cancel>Batalkan</button>
  </div>
  <p role="status" data-booking-message></p>
</section>
```

**A member's bookings**

```html
<section data-booking-mine>
  <ul><li data-booking-row><a data-booking-open href="#"><b data-booking-field="place"></b> <span data-booking-field="when"></span></a></li></ul>
  <p data-booking-when="none">Belum ada pesanan.</p>
</section>
```

### All attributes

| Attribute | On | Does |
|---|---|---|
| `data-booking-kinds` | a box | Holds the switch. Hidden when all places are of one kind |
| `data-booking-kind="time"`, `"night"` | a button | Switches between the two |
| `data-booking-input="…"` | a field | `date`, `start`, `length`, `from`, `to`, `people`, `name`, `email`, `phone`, `note`. `start` and `length` are a `<select>` |
| `data-booking-areas` | a box | Holds the area buttons. Hidden when there is one |
| `data-booking-area` | a button | The example that is repeated for every area. Its parent hides when there is one area |
| `data-booking-map` | an empty box | The map is drawn here |
| `data-booking-legend` | a list | What the colours mean |
| `data-booking-choice` | a box | Shown once a place is picked |
| `data-booking-form` | a `<form>` | Books. Hidden until someone signs in, when you ask for that |
| `data-booking-submit` | its button | Says *Book*, *Book and pay* or *Ask* by itself |
| `data-booking-login` | a link | Shown when someone has to sign in first |
| `data-booking-message` | a `<p>` | What went right or wrong |
| `data-booking-details` | a box | One booking, once it is found |
| `data-booking-timer` | a box | Shown while a clock runs |
| `data-booking-pay` | a link | Shown while there is something to pay |
| `data-booking-cancel` | a button | Shown while it can be cancelled |
| `data-booking-row` | a list item | Repeated for every booking of a member |
| `data-booking-open` | a link | Opens that booking |
| `data-booking-text="…"` | anything | One of the standard texts, in your site's language |
| `data-booking-when="…"` | anything | Shown only in these states, with spaces between them |

**`data-booking-field`** shows a fact, and hides itself when there is none:

- Where someone books: `place`, `about`, `seats`, `when`, `total`, `due`, `rest`.
- On one booking: `ref`, `status`, `place`, `area`, `when`, `name`, `people`,
  `message`, `total`, `due`, `rest`, `timerLabel`, `timer`.
- In a member's list: `ref`, `place`, `area`, `when`, `status`, `total`.

**`data-booking-when`** knows `test` on the booking page, `none` in a member's
list, and on one booking its state: `waiting`, `asked`, `confirmed`, `running`,
`ended`, `noshow`, `declined`, `expired`, `cancelled`, `refunded`, `attention`.

**For your CSS**: places on the map have `data-booking-place` and
`data-booking-state` (`free`, `taken`, `unfit`), and `aria-pressed="true"` when
picked; round ones also have `data-booking-round`. Signs have `data-booking-mark`.
`data-booking-fields` and `data-booking-box` in the standard pieces are only layout. A booking has `data-booking-status` with
its state.

## How it works

**Nobody gets a place twice.** All the times of a place are kept together, and
every booking is checked against them at the moment it is written down. When two
people press the button in the same second, one gets the place and the other is
told that it was just taken.

**While someone pays, the place is held**, 30 minutes unless you change it. They
see the time run down. If they do not pay, the place opens again by itself. A
visitor who goes back and picks something else leaves the unpaid one behind.

**A payment counts when Midtrans says so.** The plugin checks every notice's
signature and then asks Midtrans itself. If a notice never comes, it asks again
every five minutes.

**A payment that comes too late** still confirms the booking if the place is
free. If it is not, you decide.

**Cancelling.** You choose until when visitors can cancel. An unpaid booking or an
unanswered request can always be cancelled.

**Guests** open their booking with the link in their email, or in the browser they
booked with. The link holds a key, so it is as private as the email.

**The price is always yours.** If it changed while someone was choosing, they see
the new one before they book.

**Against misuse**: one email address can have 4 bookings to come (a member 20),
and get 10 in an hour. All guests together can make 60 in ten minutes. If people
still fill your calendar with false bookings, ask for a sign-in, a down payment or
your own yes.

**Personal data.** A member who deletes their account is taken out of their
bookings, and what was still to come is cancelled. You can erase a visitor's
details yourself once a booking is over. The key that opens it goes too.

## Questions and problems

**My page stays empty.** Publish the site once after installing or updating. The
box must have the attribute `data-booking`.

**It says bookings are closed.** Open **Booking**: the list at the top says what is
missing.

**A place with a payment cannot be picked.** There is no Server Key yet.

**"Bookings are closed" when I try to pay in test mode.** Enter the email address
you book with under **Who can make test payments**.

**There are no times to pick.** Look at the opening hours, the closed days, and
**Book at least … minutes before**. The shortest visit must fit before closing.

**I cannot remove a place.** Someone has booked it. Switch off **Visitors can book
it**, or cancel those bookings first.

**The time is wrong by an hour or two.** Choose your time zone: WIB, WITA or WIT.

**Paid, but it still waits.** Open the booking and choose **Check with
Midtrans**. If it
says your key is not accepted, the key belongs to the other mode.

**I already use the Midtrans account for something else.** That is fine. Each
payment tells Midtrans where to send its notice.

**What it does not do**: prices per weekday or season, a PDF invoice, discount
codes, visits without an end time, sending money back, or more nights for a guest
who is already there (add a new booking for those).

## For developers

`shared/` holds what the server, the admin screen and the website all use: the
places, the calendar and the prices. `server/slots.ts` decides who has a place,
`server/booking.ts` has the rules without any storage, and `server/desk.ts` puts
them to work. The tests are in `src/__tests__/plugins/bookingPlugin.test.ts`.

```sh
bun run instatic-plugin lint examples/plugins/booking
bun run instatic-plugin build examples/plugins/booking
bun test src/__tests__/plugins/bookingPlugin.test.ts
```
