# OurSolution Online Store

Sells the entries of one of your site's tables: downloads, classes, tickets,
services, food, parcels, anything. Buyers pay into **your own Midtrans account**,
in rupiah, and get an invoice (PDF) and an email.

Nothing is forced. A product starts empty and you add only what it needs. A
parcel does not need an address, and a download can ask for a mother's name. You
decide per product.

- [Tutorial](#tutorial): set it up and sell your first products
- [Every part of a product](#every-part-of-a-product)
- [Examples](#examples): what to add for a class, a parcel, a session, food
- [Handling orders](#handling-orders)
- [Your pages](#your-pages): the attributes, with pieces to copy
- [How it works](#how-it-works): what happens from cart to invoice
- [Questions and problems](#questions-and-problems)

## Tutorial

### 1. Install it

1. Open **Plugins**, upload `online-store.plugin.zip` and approve it.
2. **Publish the site once.** Do this after every update too: pages load the
   store's script from their next publish.

**Online Store** is now in the menu. Its screen lists what is still missing, and
the shop stays closed until the needed things are right.

### 2. Enter your Midtrans keys

In your Midtrans dashboard, open **Settings → Access Keys**. In your site, open
**Plugins → OurSolution Online Store → Settings**.

| Field | What to enter |
|---|---|
| Payments | **Test** first. Switch to **Live** when a test purchase works |
| Server Key | The Server Key of that mode. Secret |
| Signature Secret Key | Only if your dashboard shows a separate one. Otherwise leave it empty |
| Client Key | Optional. With it, buyers pay in a window on your own page. Without it, they go to the Midtrans page and come back |

Test and real payments have different keys. Change them together with the mode.

### 3. Choose your table and pages

Under **Online Store → Settings**:

1. **Products**: the table with your products, then the column with the name and
   the one with the price (a number, whole rupiah). A yes/no column for "for
   sale" is optional. The store only reads this table and never changes it.
2. **Pages**: where buyers sign in, check out, see one order, and see what they
   bought.
3. **Invoice**: your shop's name, address, logo and the start of the number.
4. **Emails**: where to tell you about a new sale.
5. **Test buyers**: in test mode only these members can buy.

### 4. Set up a product

Open **Online Store → Products** and click a product. An untouched one shows only
what you can add. First say what happens after the payment, with one or both of:

- **Something to open**: links and texts the buyer gets at once.
- **Something I do**: you pack, send, call or prepare it.

Without one of these a product cannot be bought, because the buyer would pay for
nothing. Everything else is optional: click **Add something**, fill it in, and
press **Save**. **Remove** takes a part off again.

### 5. Ask the buyer something

1. In the product, click **Add something → Questions**.
2. Write the question: *Delivery address*, *Mother's name*, *Which size?*
3. Pick the kind of answer, and whether it must be answered.
4. **Save this question**, then **Save** the product.

The question now belongs to your shop: other products can use it with one tick.
All your questions are under **Extras**.

### 6. Buy it yourself

1. Add your own email address under **Test buyers**.
2. Sign in on your site as that member, buy the product and pay with
   [Midtrans' test cards or simulator](https://docs.midtrans.com/docs/testing-payment-on-sandbox).
3. The order shows as paid, the invoice opens, and both emails arrive.

Then switch to real payments and enter your real keys. Test purchases open
nothing from then on, and have their own invoice numbers (`TEST-…`).

## Every part of a product

| Part | What it does |
|---|---|
| **Something to open** | Links and texts, shown on the buyer's purchases page after paying |
| **Something I do** | Your own words, such as *Pack and send*. Only you see them. Paid orders wait under **To do** |
| **Stock** | How many are left. Goes down with every sale and stops selling at zero. Without it there is no limit |
| **More than one per order** | Lets buyers choose how many, with a lowest and a highest number. Without it an order has one |
| **Questions** | What the buyer fills in before paying |
| **Fees** | Added on top of the price, by name |
| **Tags** | Your own labels: *food*, *online*, *fragile* |
| **Details** | A name and a value: weight, size, product code or anything else. Tick **Only I see it** to keep one off the site |

**How often can one account buy it?** is always there. *Once* suits a class or an
e-book: the buyer has it from then on. *Again and again* suits parcels, tickets
and sessions: every purchase is a new order.

### Questions

| Kind of answer | Accepts |
|---|---|
| Short text, Long text | Anything, up to 300 or 2000 characters |
| Phone number, Email address, Number, Date | Only what looks like one |
| Pick one from a list | One of the choices you wrote, one per line |
| Yes or no | One of the two |
| A box to tick | For "I agree to…". If it must be answered, it must be ticked |

- **Ask with every order** asks it whatever is in the cart, once per order.
- Two products that ask the same question ask it once.
- A returning buyer finds their earlier answers filled in. Boxes to tick are
  always ticked anew.
- Ask only what you need. You are keeping people's personal data.

### Fees

*Once per order* is charged one time, however many products carry it. *For every
piece* is multiplied by the number of pieces that carry it. Fees are fixed
amounts: the store does not ask a courier for its prices.

### Tags

A tag can show on the product's page, **warn you on the order**, or both.
*Fragile* or *dangerous* with the warning on stands out when you pack.

## Examples

| You sell | Add |
|---|---|
| An online class | Something to open. Sold once |
| An online class with a certificate | The same, and a question: *Name on the certificate* |
| A parcel | Something I do (*Pack and send*), Stock, Questions (*Address*, *Phone*), Fees (*Shipping*). Sold again and again |
| Something people pick up | Something I do, and a question: *When will you come?* No address, no fee |
| Food | Something I do, More than one per order (at least 10), a question for the date, a tag |
| A session or a call | Something I do, a question for the phone number. Sold again and again |
| Tickets | Something to open, Stock, More than one per order |

## Handling orders

**Online Store → Orders** lists every order. The number on the tab counts the
ones that wait for you; the filter **To do** shows only those.

Open an order to see the products, warnings, answers and fees. When you did your
part, write a message if you like (a tracking number, a time) and press **Mark as
done**. The message shows on the buyer's order page. The email only says there is
news and links there, because an email may not carry an address someone typed.

- **Check with Midtrans** asks again whether it is paid.
- **I returned the money** does not move money. Return it in Midtrans or by bank
  transfer first; this closes the purchase. Stock does not come back by itself:
  raise it if you can sell the piece again.
- **Export** saves the list as CSV, with answers and fees.

## Your pages

The plugin adds one script and no design. You mark up your own elements, and the
script fills them in. **You do not have to change your pages to use the parts
above**: without a place of their own, questions stand above the pay button, fees
stand as rows below the products, a number stands behind the name, and your
message to the buyer shows in `data-store-message`. Buyers can only choose how
many when a page has a `data-store-quantity` box.

### Pieces to copy

A product page. In a template for your table, `{currentEntry.slug}` is the slug.

```html
<div data-store-product="{currentEntry.slug}">
  <p data-store-field="left" hidden></p>
  <ul data-store-tags hidden><li data-store-tag>Tag</li></ul>
  <dl data-store-details hidden>
    <div data-store-detail><dt data-store-field="label">Name</dt><dd data-store-field="value">Value</dd></div>
  </dl>
  <label hidden>Quantity <input type="number" name="quantity" data-store-quantity></label>
  <button type="button" data-store-buy="{currentEntry.slug}">Buy now</button>
  <button type="button" data-store-add="{currentEntry.slug}">Add to cart</button>
  <p role="status" data-store-message hidden></p>
</div>
```

The checkout page.

```html
<p role="status" data-store-message hidden></p>
<div data-store-cart data-store-when="filled" hidden>
  <ul><li data-store-row>
    <span data-store-field="title">Product</span> <span data-store-field="price">Rp0</span>
    <label hidden>Quantity <input type="number" name="quantity" data-store-quantity></label>
    <button type="button" data-store-remove>Remove</button>
  </li></ul>
  <ul data-store-fees hidden><li data-store-fee><span data-store-field="name">Fee</span> <span data-store-field="amount">Rp0</span></li></ul>
  <p>Total <b data-store-total></b></p>
  <div data-store-questions hidden>
    <div data-store-question><label data-store-field="label">Question</label><input name="answer" data-store-control><small data-store-field="help"></small></div>
  </div>
  <a data-store-login data-store-when="signed-out" href="/sign-in" hidden>Sign in to pay</a>
  <button type="button" data-store-checkout data-store-when="signed-in" hidden>Pay now</button>
</div>
<p data-store-when="empty" hidden>Your cart is empty.</p>
```

The order page.

```html
<p data-store-when="order-opens" hidden>Thank you! It is ready to open.</p>
<p data-store-when="order-preparing" hidden>Thank you! We are preparing your order.</p>
<div data-store-order>
  <b data-store-field="ref"></b> <span data-store-field="status"></span>
  <p data-store-field="task" hidden></p>
  <p data-store-field="news" hidden></p>
  <ul><li data-store-row><span data-store-field="title">Product</span> <span data-store-field="price">Rp0</span></li></ul>
  <ul data-store-fees hidden><li data-store-fee><span data-store-field="name">Fee</span> <span data-store-field="amount">Rp0</span></li></ul>
  <p>Total <b data-store-field="total"></b></p>
  <dl data-store-answers hidden><div data-store-answer><dt data-store-field="label">Question</dt><dd data-store-field="value">Answer</dd></div></dl>
  <a data-store-link="purchases" href="/mine">Open it</a>
  <a data-store-link="pay" href="/pay">Pay now</a>
  <a data-store-link="invoice" href="/mine">Invoice</a>
</div>
```

Good to know:

- Give what starts hidden the `hidden` attribute, and check that your CSS lets
  `[hidden]` hide it.
- Give `img[data-store-image]` a placeholder `src` and form fields a `name`.
- A label around `data-store-quantity` is hidden with it when there is nothing to
  choose.

### All attributes

| Attribute | On | Does |
|---|---|---|
| `data-store-add="<slug>"` | button | Puts the product in the cart. Optional: `data-store-image` (address of its picture), `data-store-cart-page` (where a second press goes) |
| `data-store-buy="<slug>"` | button | The same, and goes to checkout |
| `data-store-product="<slug>"` | box | What the store knows about one product |
| `data-store-quantity` | input | How many. In a cart row, in a product box, or anywhere with the slug as its value |
| `data-store-count` | any | Pieces in the cart, hidden at 0 |
| `data-store-cart` | box | One `data-store-row` inside is repeated for each product |
| `data-store-total` | any | Total of the cart, with fees |
| `data-store-fees` | box | One `data-store-fee` for each fee of the cart, or of the order when it stands inside `data-store-order` |
| `data-store-questions` | box | One `data-store-question` for each question. `data-store-control` in it is replaced by the right field and passes on its class |
| `data-store-checkout` | button | Opens the payment |
| `a[data-store-login]` | link | Sign-in page, and back here |
| `data-store-message` | any | What the store has to say |
| `data-store-text="<key>"` | any | One of the texts from the settings |
| `data-store-purchases` | box | One `data-store-row` for each product bought, and in it one `data-store-item` for each thing to open |
| `data-store-orders` | box | One `data-store-row` for each order |
| `data-store-order` | box | The order named in the address (`?order=`), with a `data-store-row` for each product |
| `data-store-answers` | box | One `data-store-answer` for each answer of that order |
| `data-store-when="<states>"` | any | Shown only in one of these states |

| Inside | `data-store-field` | `a[data-store-link]` |
|---|---|---|
| product box | `title`, `price`, `left`; lists `data-store-tags` and `data-store-details` | |
| detail | `label`, `value` | |
| cart row | `title`, `price` (of all pieces), `each` (of one), `quantity` | `product`; also `img[data-store-image]` and a button `data-store-remove` |
| fee | `name`, `amount` | |
| question | `label`, `help` | |
| answer | `label`, `value` | |
| purchase row | `title` | `product` |
| purchase item | `label`, `text` | `open` |
| order, orders row | `ref`, `status`, `total`, `date`, `invoice`, `titles`, `task`, `news` | `invoice`, `pay`, `order`, `purchases` |
| row of an order | `title`, `price`, `each`, `quantity` | |

States: `open`, `closed`, `test`, `signed-in`, `signed-out`, `filled`, `empty`,
`has-purchases`, `no-purchases`, `has-orders`, `no-orders`, `order-waiting`,
`order-delivered` (paid), `order-opens` (paid, with something to open),
`order-preparing`, `order-done`, `order-expired`, `order-cancelled`,
`order-refunded`, `order-attention`, `order-not-found`.

For your CSS: buttons and product boxes get `data-store-state` (`ready`, `owned`,
`soldout`, `unavailable`), order boxes `data-store-status` and `data-store-task`,
questions `data-store-type`, and `data-store-invalid` when the answer is missing.

## How it works

1. **Cart.** It lives in the visitor's browser and holds only slugs and numbers.
   The page asks the store for names, prices, fees and questions.
2. **Pay.** The browser sends the cart, the answers and the total it showed. The
   store looks everything up again: published price, limits, stock, fees and
   answers. A different total or a missing answer is refused, so nobody pays a sum
   they did not see.
3. **Order.** It is written down first, with the prices, fees and answers of that
   moment. Changing a product later does not change an order. Its pieces are taken
   out of the stock for this buyer, so two people cannot buy the last one.
4. **Payment.** Midtrans takes the money. When its window cannot load, the buyer
   goes to the Midtrans page.
5. **Notice.** Midtrans tells the store. The notice must be signed, and even then
   the store asks Midtrans itself, and compares the order, amount and currency.
   What the buyer's browser reports only decides which page comes next.
6. **Paid.** The product opens, the invoice gets its number, both emails go out,
   the pieces leave the stock, and the order goes to **To do** if you have
   something to do.
7. **Not paid in time.** The order ends and its pieces go back on sale.

Every hour the store checks what was missed: a lost notice, an email that failed,
pieces of an order that ended. You see this as **catch-up** under Scheduled Jobs,
next to **deleted-members**, which removes the details of members who left.

When something does not add up, the store opens nothing or keeps things as they
are, and tells you on the order:

| Note | Means |
|---|---|
| Another amount | Midtrans received a different sum. Nothing was opened |
| Paid twice | Two payments for one order. Return one |
| Bought twice | The buyer already had it from another order |
| More than there was in stock | Someone paid after their time was over, when the piece was already sold |
| Part returned, chargeback | Money went back. A full refund closes the purchase, a part does not |

**What is kept.** Orders keep the buyer's name, email and answers. When a member
is deleted these are removed; the order and the invoice stay for your books. The
member's data export includes their orders and answers.

**Who can see what.** Visitors see tags and details unless you hide them, and the
number left when you count stock. Links, texts, your tasks, warnings and hidden
details are never sent to a page. Secret keys are stored encrypted. The Client Key
is public by design, and one that is not a client key is not sent.

## Questions and problems

| | |
|---|---|
| The buttons do nothing | Publish the site once |
| "Not ready" on a product | Add **Something to open** or **Something I do** |
| "Payments are closed" | Look at the list on the Online Store screen. In test mode: is this member a test buyer? |
| Sold out, but I have more | Raise the number under **Stock**. Pieces of unpaid orders come back when their time to pay is over |
| "The stock changed while you were editing" | Someone bought one meanwhile. Check your number and save again |
| A buyer paid but it still says waiting | Open the order and press **Check with Midtrans** |
| I removed a question | Orders keep the answers they have |

Good to know:

- Whoever has a link can open it. Use links that are hard to guess.
- The invoice is not a tax invoice (faktur pajak). Letters outside the Latin
  alphabet are printed as a question mark.
- **Removing the plugin deletes its orders.** Export them first.
- Not included: sizes or colours with their own stock, discount codes, live
  courier prices, buying without an account.

## For developers

Needs an Instatic with owner-granted tables (`@owner-granted`, migration `054`).
`shared/parts.ts` holds what a product can be built from, `server/order.ts` the
rules of an order, `server/stock.ts` the counting. Tests:
`bun test src/__tests__/plugins/onlineStorePlugin.test.ts`.

Build: `bun run instatic-plugin build examples/plugins/online-store` (needs the
`zip` command), which writes `online-store.plugin.zip`.
