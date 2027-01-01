# Inventory — what the old system has, and how we build ours

Read from the old system's screens on 6 Dec 2026 (look only; nothing was saved or changed there).
The old Inventory menu has **9 pages**. Below: what each one shows and does, then a build plan for Meltek MMS.

---

## 1. The 9 pages in the old system

### 1.1 Stock Register — the main stock table
One row per item, with tabs **All Stock · SFG Stock · FG Stock · Excess Qty**.
Filters: search, item type, UOM, date range · **Export Excel**.

Summary cards: Total RM items (1,627) · Positive stock (867) · Excess stock (175) · Est. stock value · Pending amount · Zero/negative stock (761).

| Tab | Columns |
|---|---|
| All Stock (RM) | Item code, Name, Description, HSN/SAC, Type, Purchase UOM, Reorder level, MOQ, Pack qty, **Physical qty**, **MIP qty** (material in purchase: still to come on open POs), **Allocated qty** (still to be issued to open plans); a click on either lists the POs or plans behind it, Stock UOM, **Available stock**, **WIP qty**, **Excess qty**, **Rejected qty**, **Damaged qty**, **Lost qty**, Opening qty, Opening date, Job-work stock, Last updated |
| SFG Stock (138) | SKU, Name, Description, HSN, Type, UOM, Price, SFG stock qty, Made-to-stock qty, Total stock, Stock value, Last updated |
| FG Stock (40) | SKU, Name, Description, HSN, Type, UOM, FG stock qty, Made-to-stock qty, Last updated |
| Excess Qty (58) | RM columns up to Excess qty, plus a **Return to Physical** action |

Rule seen in the data (checked on five rows, 31 Dec 2026): **Available = Physical + MIP + Excess − Allocated** (e.g. 159.87 + 546.13 + 2 − 651 = 57). Excess is material left on the shop floor beyond what its plans need; **Return** moves it back to Physical. Many items are negative, so the old system lets stock go below zero.

### 1.2 Stock Reconciliation — fix the system figure to match a physical count
Tabs: **New Reconciliation · History · Return Challan · Stock Report**.

- **New Reconciliation** — 3 steps: (1) pick item → shows description and stock UOM; (2) current system stock: Physical, Damaged, Lost/Theft, Rejected; (3) enter actual: Opening qty, Opening date, Damaged, Lost/Theft, Rejected, Remarks → **Accept & Update**.
- **History** (3,862 entries, Export XLSX): SKU, Item, Type, Recon. type (Opening…), Open qty, Open date, Damaged, Lost, Rejected, Prev physical, New physical, Status (Accepted), Date.
- **Return Challan** (SRC-MEL-0001…0012): send rejected/damaged material back to the vendor. Columns: Created at, Challan no., Type (Rejected), Vendor, Rej. qty, Dam. qty, Status (**Pending · Partially Replaced · Replaced · Scrap**), PDF. Button: New Return Challan.
- **Stock Report**: pick item + date range → date-wise movement table (ledger).

### 1.3 Material Inward (GRN) — goods received
List: Received at, **GRN no.** (GRN-MEL-1227), GRN type, Invoice no., Invoice date, Supplier, Transport, PO no., Status (**Open · Short Closed · Completed · Closed**), PDF, Edit/Delete.

**Create Material Inward** form:
- Header: GRN no. (auto), **GRN type** (Purchase · Job Work · Challan (Return Replacement)), Invoice no., Invoice date, Supplier, **PO number** (only that supplier's open POs), Transport, PO status after this GRN (Open · Short Closed · Closed/Cancelled).
- Items (loaded from the PO): SKU, Item, Description, HSN, Type, UOM, Pack qty, Balance stock, Balance purch. qty, **Rcv. purch. qty** (typed; shows the stock-UOM equivalent), Pending purch. qty, Pending stock, Rate, GST %, Total.
- Rule: you receive in **purchase UOM**; stock UOM is worked out from it. You may receive **more than pending** (vendor sent extra → excess).
- "SHORT CLOSE" rows close a PO without receiving.

### 1.4 IQC — incoming quality check of each GRN
List: Received at, GRN no., GRN type, Invoice, Supplier, PO no., Status (**Pending · Approved · Partially Approved · Rejected**), Return challan, Action (170 entries).
**Inspect** window per GRN: rejection reason for the whole GRN; per item: approve tick, rejected qty, rejection reason, inspection qty (stock UOM), status → **Reject All · Save · Close**.
Rejected qty feeds Rejected stock → Return Challan.

### 1.5 Material Issue — give material to production
One row per **production plan** (PRD-360…): Created, Updated, Prod. no., PO no. (customer order), Job order status (Not Created · Inhouse · …), SKU, Item, Type (FG/SFG), Prod. qty, Start date, Expected delivery, Completion date, Status (**Pending · In Progress · On Hold · Cancelled · Completed**).
Cards: Total issues 193 · Pending 73 · In progress 120 · Completed · On hold.

**Issue screen** (Issue ID MI-2026-360) — locked until a **job order** exists:
- Header: FG/SFG, customer, enquiry no., production qty, expected delivery.
- **Required SFGs**: SKU, Item, UOM, Location, Required, Issued till date, Excess, Pending, Status.
- **Required RMs (from the BOM × production qty)**: SKU, Item, HSN, UOM, **Location**, Required qty, Issued till date (ITD), Issue qty (typed), Floor qty, Excess qty, Excess on floor, Pending qty, Last issued, Status.

### 1.6 Mat. Issued History
Two views: **Consolidated** (one row per issue order: 360) and **Item Wise** (22,429 line items).
Columns: Issued at, Issue ID, Job order/Prod. no., SKU, Item, Type, Prod. qty, Start, Exp. delivery, Completion, Status (Pending · In Progress · Completed · Short Closed · Issued), PDF.

### 1.7 Job Work Stock (Job Worker Stock Register)
Material sitting with job workers (outside or in-house).
Columns: J.O. no. (JOB-MEL-0595), Prod. ID, PO no., Vendor, Item code, Item, **Allocated, Issued, Excess, Consumed till date, Physical, Lost/Damaged, P.L. qty, Returned, Balance, J.W. stock**, Last updated.

### 1.8 Vendor Excess
Extra material a vendor sent (over the PO), per vendor: Vendor, Item code, Item, Total excess qty, Last updated, Actions. Filter by vendor. (Empty right now.)

### 1.9 Consumable Indent — request shop consumables
Tabs: **New Indent · Indent History · Issue Slip**.
- New indent: search & add items, Purpose, Department, Remarks; per item: Physical, MIP, Available, Already indented, **Indent qty**, Remarks → Create Indent.
- History (CI-2026-0703…): Indent no., Date, Purpose, Department, Items, Status (**Issue-Pending · Partially Issued · Completed · Cancelled**), Created by. Export Excel.
- Issue Slip: the store issues against pending indents.

---

## 1.10 Notes, hints and rules shown on the screens (word for word where useful)

| Where | Note / hint | What it means for us |
|---|---|---|
| Material Inward form | "For Purchase GRN, material inwarding is done using Purchase quantity in the 'Rcv. Purch. Qty' column. You can also inward extra quantity beyond pending if the supplier sends more material. The stock quantity (Stock UOM) is automatically calculated from the Purchase quantity and will be used for inventory management." | Receive in purchase UOM, convert to stock UOM (RM master has both). Over-receipt allowed → goes to Vendor Excess. |
| Material Inward form, Rcv. qty cell | Shows "Stk: 0.000 Nos" under the typed qty | Live conversion preview. |
| Material Inward, GRN type = **Challan (Return Replacement)** | Fields change: **Return Challan** (pick one), **Original PO/GRN** ("Auto-filled from challan") | Replacement goods come in against a return challan, not a PO. |
| Material Inward, GRN type = **Job Work** | Same fields as Purchase (supplier → PO) | Job-work receipts use job-work POs. |
| Material Inward list | Rows "SHORT CLOSE" with no GRN no. | Closing a PO short is recorded as an inward row with status Closed. |
| IQC inspect | "Inward Rejection Reason (required for rejecting all items)" · "Items (Inspection Quantity in Nos)" | Reason is mandatory for Reject All; per-line reason for partial rejects. |
| Return Challan, type **Rejected (Return to Vendor)** | "Items with rejected qty – vendor per item from master" · "Note: For rejected items, select the responsible vendor for each item from the dropdown in the table below. Vendors are fetched from vendor master mappings." | Each item's vendor list comes from the RM ↔ vendor mapping in the master. One challan can cover several items, each with its own vendor. |
| Return Challan, type **Scrap (Damaged Items)** | "Items with damaged qty – select general vendor" · "Select Vendor from Master" (e.g. a scrap dealer) | Damaged stock goes to one chosen vendor (scrap dealer). |
| Return Challan table | Columns Rejected/Damaged qty → **Return qty** (typed) | Partial returns allowed. |
| Stock Reconciliation | "Type at least 2 characters to search…" · Item Name is required | — |
| Stock Report | "Select a raw material and date range, then click 'Generate Report' to view detailed stock movements in a date-wise table format." | Per-item ledger by date. |
| Material Issue (no job order yet) | "Job Order Not Created – Material Issue View Only. The job order for this production has not been created yet. You can view the material details but cannot issue materials until the job order is created. Please create a job order first." | Issue is blocked until a job order exists. |
| Material Issue, SFG section | "The following SFGs are required for this production plan. Issue SFGs from SFG inventory before proceeding with production." | SFGs are issued first, from SFG stock. |
| Material Issue, RM table | "Excess Qty on Floor" already has values on a new plan | Leftover material on the shop floor from earlier jobs is tracked and can be used before issuing more. |
| Consumable Indent | "Search by SKU code or Item name…" · "Enter purpose…" · "Enter department…" (free text) · "No items added. Search and select items above." | Department and purpose are free text (could become a list). |
| Stock Register cards | "In stock register" · "Items in stock" · "Over-stocked items" · "Based on item price" · "Awaiting value" · "Needs replenishment" | Card captions. |

Numbering seen: GRN-MEL-#### · SRC-MEL-#### (return challan) · MI-2026-### (issue) · PRD-### (production) · JOB-MEL-#### (job order) · CI-2026-#### (consumable indent) · PO/IS/### (purchase PO) · PO-#### (customer order).

---

## 1.11 Production menu (read 31 Dec 2026)

| Old page | Ours |
|---|---|
| **Job Order**: plan lines without a job order; tick, then Raise Job Order | `/production/job-order`. One job order per plan. The old list also shows every SFG inside a plan as its own line; ours needs a separate plan for that SFG |
| **Job Work Register**: every job order with maker, dates, status, PDF | `/production/job-register`, with item, quantity and made added, and the printed job order |
| **Job Work Mat. Receipt**: goods back from job workers | `/production/job-receipt`: batches of job orders given outside |
| **Production Inward** (PIN-MEL-####): goods made in-house | `/production/inward`: batches of in-house job orders. Batches saved before this carry the plan's number (PRD-0005-1) |

---

## 1.12 Purchase menu (read 31 Dec 2026)

- **Compilation**: #, SKU, Item, Description, Short Stk, Stk UOM, Pur. Qty, Pur UOM, Pack Qty, MOQ, Sugg. Qty (≥ MOQ), MIP Stock, Last Pur. Rate, Vendor, Last Del. Date, Total Price. Cards: Short stock, Total items, With vendor, Without vendor, Est. PO value.
- **Draft PO**: #, Created At, Enquiry, Date, Vendor, Last Delivery Date, Total, PDF, Enquiry Status, Action. Cards: Total, Pending, Approved, Partial, Rejected.
- **PO Management**: the same plus Purchase Order No and Status, no cards. Filters: All, Pending, Partially Approved, Approved, Rejected, Delivered, Short Closed, Closed, Cancelled.
- **PO Pendency**: #, PO No, Supplier, SKU, Item, PO Qty, Inward Qty, Bal Qty, Rate, Received Amount, Pending Amount, Ex Delivery Date. Cards: Total results, PO qty, Bal qty, Received, Pending amount.

Ours differs: no separate Date column (Created At has it) and no Pur. Qty column; Compilation also shows Physical and Allocated, and any vendor can be chosen when none is mapped.

## 2. How stock moves (one picture)

```
 Purchase PO ──► Material Inward (GRN) ──► IQC ──┬─► Approved  → Physical stock (+)
                                                  └─► Rejected  → Rejected stock → Return Challan → Replaced / Scrap
 Physical stock ──► Material Issue (to a production plan / job order) → WIP / Job-work stock (−)
 Physical stock ──► Consumable Indent → Issue Slip (−)
 Physical count ──► Stock Reconciliation (± to the counted figure; damaged / lost / rejected)
 Production done ──► SFG / FG stock (+)
```

Every one of these is a **stock movement**. If we save each movement as one row (item, location, qty ±, type, reference, date, who), every figure above — physical, issued till date, job-work balance, the date-wise Stock Report — is just a sum over those rows. That is the single most important design choice.

---

## 3. Our plan for Meltek MMS

We already have the masters these pages need: **RM, UOM, SFG, FG, Location, Vendor, Customer, Vertical (companies)**, plus users, per-page permissions and change history.

Build in this order — each step is usable on its own:

| Step | What | Depends on |
|---|---|---|
| **1. Stock ledger + Stock Register** | `stock_movement` table; Stock Register page with the RM / SFG / FG tabs, filters, cards, Excel export; opening stock import from the old system's Excel | masters (done) |
| **2. Stock Reconciliation** | count → adjust movement; history; date-wise Stock Report per item | 1 |
| **3. Material Inward (GRN)** | GRN against a vendor (PO optional until Purchase exists); purchase-UOM → stock-UOM; GRN PDF | 1 |
| **4. IQC + Return Challan** | approve/reject per line; rejected stock; return challan with Pending/Replaced/Scrap | 3 |
| **5. Consumable Indent + Issue Slip** | simplest issue flow; proves "issue" before production exists | 1 |
| **6. Material Issue + Issued History + Job Work Stock** | needs **BOM, production plans and job orders** (old Production menu) | Production module |
| **7. Vendor Excess** | falls out of GRN receiving more than the PO | 3 |

Things to decide before step 1 (I'll ask when we start):
1. **Negative stock** — the old system allows it (761 items at zero/negative). Block it, warn, or allow?
2. **Per company** — keep stock separate per vertical/company (matches the company switcher)?
3. **Per location** — the old system keeps one figure per item and shows a location; do we track stock **per location** (store / CS row / floor)?
4. **Purchase orders** — GRNs in the old system hang off POs (Purchase menu). Do we build Purchase first, or allow GRNs without a PO for now?
5. **Opening stock** — export the old Stock Register to Excel and import it as our opening balance? (needs a download from the old site — I'll ask before downloading.)

Not looked at yet: the old **Purchase**, **Production** and **Customer Order** menus — Material Issue, Job Work and GRN depend on them.

## 4. Built (Dec 2026)

All 9 old pages now exist in Meltek, plus **Production › Production plans** (plans, job orders, recording production), which Material Issue needs.
Stock buckets: Physical · In IQC · WIP · Damaged · Lost · Rejected — all sums of the one `stock_move` ledger.
Defaults chosen for the open questions: negative stock allowed (shown red) · no per-company or per-location split · GRN with or without a PO · opening stock entered as a count.
**Purchase** menu: Compilation (short items = physical + on order − allocated to open plans; tick, pick vendor, Raise PO — one PO per vendor) · Draft PO (approve or reject each line, edit rate) · PO management (all POs, short close) · PO pendency (approved lines still to come, delayed / on time).
A GRN can pick an approved PO of the same supplier; the PO shows Delivered once every approved line is received. RM purchase→stock UOM uses the item's Base Qty.
**Printed papers** (`inventory/Sheets.tsx`; our own layout, the old papers were not opened): PO (says DRAFT, REJECTED or CANCELLED when it is; rejected lines left out), GRN (quantities only), return challan (one per vendor, no value), material issue slip (one issue or everything issued so far), consumable issue slip. Each prints under the company saved on the document.
Not done yet: correcting return challans and consumable indents.
**Customer Order** menu: CPO Registration · CPO Pendency · Production List · Dispatch Order (DO-MEL-####: sends goods against an order line, never more than is left; physical stock goes down on the dispatch date and may go negative; an order with dispatches cannot be deleted or cut below what was sent; cancelling a dispatch puts its stock back and keeps the record; each dispatch prints a delivery challan; right `cpo.dispatch`). The same item can be on an order more than once (the form asks first): the second line is stored with `no: 2` and its key ends in `#2`, so deliveries, plans and allocations stay with their own line.
**Stock Register** follows the old page: tabs All Stock · SFG Stock · FG Stock · Excess Qty with its columns, cards and MIP pop-up. The figures that no bucket holds (MIP, Allocated, Excess, Job work, Made to Stock, Opening) come from `GET /stock/register` (`registerFigures` in `register.ts`), over every company's plans and POs since stock is shared. `POST /stock/excess/return` (right `production.issue`) moves floor excess from WIP to Physical, oldest plan first. Ours beyond the old one: In QC and Location (tick them under Columns), the filter list, and a row opens the item's movements. Goods sent by a vendor beyond the PO stay on Vendor Excess. **Allocated** (our addition): a plan holds its own parts and also the material to make the SFGs inside them, down to raw material (`addInside`), by the masters' BOMs as they are now. SFGs that are in stock or in quality check (less what customer orders hold), on order, or still to come from an open plan without a customer order are taken off first, oldest plan first, so an SFG's own plan does not count its material twice. Compilation uses the same figure.
**Partial production and final quality check** (our addition; the old system only has a planned Insp. Date): a plan is made in batches (PRD-0007-1, -2…). Each batch uses its BOM share of the material on the floor, never more than was issued. The last batch closes the plan: leftover material is returned or booked as used, and a quantity not made goes back to pending.
A batch waits in "In QC" stock until the check passes it (physical stock), rejects it (rejected stock, reason needed) or marks it for rework (stays waiting). Items whose master says Quality Inspection "Not-required" skip the check. CPO Pendency counts only passed goods as allocated. Plans completed before this keep their figures. The check has its own access tick: Production plans › Final QC.

**One order page** (`/customer-order/order`): any POR No. opens it — items with their pendency, production plans, dispatches and a timeline.
**RC-PO Report** (CPO Registration, second tab, as in the old system): per rate contract PO RC value, RO received value (release order qty × rate, basic) and pending (`rcProgress`). Ours beyond the old one: validity and status, received bar, dispatched value, release orders and items inside a row, filters, sorting and Excel.
**Customer returns** (our addition, CR-MEL-####, right `cpo.dispatch`): from a dispatch on Dispatch Order; good pieces go to physical stock, rejected ones to rejected stock. "Replacement" makes them pending on the order again, "Credit" leaves the order as delivered. A dispatch with a standing return cannot be cancelled; a return can be cancelled until its replacement is sent.
**Short close** (our addition, right `cpo.edit`): on the order page, per item, with a reason. The closed quantity (`closed` on the order) comes off the schedule everywhere, so it is not pending and holds no stock; Reopen puts it back. Open production plans go on.
**Bell**: `GET /alerts` counts overdue and ready order lines, plans waiting for QC or late, GRNs waiting for IQC, POs to approve and raw materials at reorder level, each only for users who may open that page; an alert opens the page already filtered.
**Ready to send** (Dispatch Order): stock first serves what is held for each order line, then the earliest delivery date (`readyToSend`).
**Production Planning components**: Final assembly (the item's own BOM) or Full breakdown (every level), explained by the i button, by type (FG / SFG / RM); a row opens to its description and where it is needed (`materials` in `BomSheet.tsx`, gross quantities).
**Dates** show as dd-mm-yyyy everywhere; date boxes use `shared/DateInput`.
**Correcting saved documents** (the old system edits and deletes; ours keeps the record). Every change needs a reason and is in the audit log.
- GRN (`inward.edit`): correct quantities until IQC, and invoice, rates and remarks after it; stock is booked by the difference (`ledgerFix`). Cancel takes its stock out again and its PO or challan waits for the goods again; refused when its rejected goods already went back to the vendor.
- PO (`purchase.edit`): a new date or remark keeps its approval; a change to vendor, company or items goes back for approval and only while nothing is received. Cancel only while nothing is received, otherwise short close.
- Material issue (`production.issue`): correct each issue's quantities or take it back, never below what is already used, and not on a finished plan (`fixIssue`).
