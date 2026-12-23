# OurSolution Online Store

Sells the entries of one of the site's tables. Buyers pay through the shop
owner's own Midtrans account, and get what they bought, an invoice (PDF) and an
email. One product, one time, in rupiah. Buyers sign in before they pay.

Needs an Instatic with owner-granted tables (`@owner-granted`, migration `054`).

## Setting up

1. Install the ZIP. **Publish the site once**, now and after every update: pages
   only load the store's script from their next publish.
2. Under **Plugins → OurSolution Online Store → Settings**: test or real
   payments, and the Midtrans keys of that mode.
3. Under **Online Store → Settings**: the table and its columns, the four pages,
   the shop on the invoice, the address for sales notices, language and texts.
4. Under **Online Store → Products**: what a buyer gets for each product. A
   product without anything cannot be bought.

The screen lists what is still missing. The shop stays closed until it is right.

In test mode only the members listed under **Test buyers** can buy, because a
test purchase really opens the product. Test purchases open nothing once real
payments are on, and have their own invoice numbers (`TEST-…`).

## On the pages

The plugin adds one script and no styles. Mark up the site's own elements:

| Attribute | On | Does |
|---|---|---|
| `data-store-add="<slug>"` | button | Puts the product in the cart. Optional: `data-store-image` (address of its picture), `data-store-cart-page` (where a second press goes) |
| `data-store-buy="<slug>"` | button | The same, and goes to checkout |
| `data-store-count` | any | Number in the cart, hidden at 0 |
| `data-store-cart` | box | One `data-store-row` inside is repeated for each product |
| `data-store-total` | any | Total of the cart |
| `data-store-checkout` | button | Opens the payment page |
| `a[data-store-login]` | link | Sign-in page, and back here |
| `data-store-message` | any | What the store has to say |
| `data-store-text="<key>"` | any | One of the texts from the settings |
| `data-store-purchases` | box | One `data-store-row` for each product bought, and in it one `data-store-item` for each thing to open |
| `data-store-orders` | box | One `data-store-row` for each order |
| `data-store-order` | box | The order named in the address (`?order=`), with a `data-store-row` for each product |
| `data-store-when="<states>"` | any | Shown only in one of these states |

Inside a box:

| Box | `data-store-field` | `a[data-store-link]` |
|---|---|---|
| cart row | `title`, `price` | `product`; also `img[data-store-image]` and a button `data-store-remove` |
| purchase row | `title` | `product` |
| purchase item | `label`, `text` | `open` |
| order, orders row | `ref`, `status`, `total`, `date`, `invoice`, `titles` | `invoice`, `pay`, `order`, `purchases` |
| row of an order | `title`, `price` | |

States: `open`, `closed`, `test`, `signed-in`, `signed-out`, `filled`, `empty`,
`has-purchases`, `no-purchases`, `has-orders`, `no-orders`, `order-waiting`,
`order-delivered`, `order-expired`, `order-cancelled`, `order-refunded`,
`order-attention`, `order-not-found`.

In a template for the table, use `{currentEntry.slug}` for the slug. Give an
element that starts hidden the `hidden` attribute, and check that the site's CSS
lets `[hidden]` hide it. Give `img[data-store-image]` a placeholder `src`:
Instatic's import drops a picture without one. Buttons get `data-store-state`
(`ready`, `owned`, `unavailable`) and order boxes `data-store-status` for CSS.

## How money is kept safe

- The browser sends slugs and the total it showed. Names and prices are read
  from the published table; a different total is refused.
- A notice must be signed. Even then the store asks Midtrans itself, and
  compares the order number, amount and currency before anything opens.
- A repeated, late or lost notice ends in the same place. Orders that wait are
  checked every hour, and when the buyer returns.
- A wrong amount opens nothing and goes to **Needs attention**.
- A full refund or chargeback closes the purchase. A partial one, or an order
  paid twice, is noted on the order and leaves it open.

## What to know

- Links and texts only. Whoever has a link can open it, so use ones that are
  hard to guess.
- Not a tax invoice (faktur pajak). Letters outside the Latin alphabet are
  printed as a question mark.
- When a member is deleted, their name and address leave the order list. The
  order and the invoice made at payment are kept for the books.
- **Removing the plugin deletes its orders.** Export them first.
- Not included: shipping, stock, discounts, buying without an account.

Build: `bun run instatic-plugin build examples/plugins/online-store` (needs the
`zip` command), which writes `online-store.plugin.zip`.
