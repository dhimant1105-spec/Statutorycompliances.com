# PF Automation & ECR Generator - Multi-Company Edition

A static, browser-only PF utility for GitHub Pages. No server, build step, API key or external service. It now supports several client companies, three user roles, financial years, an owner console, cross-company ECR reports and an audit log.

## What is new
- **Owner console (Admin 1):** create companies (name, logo, establishment code), activate or deactivate them, create users (Admin 2 or View) under any company, assign users to more than one company, reset passwords (one user, or everyone in a company), download cross-company ECR reports, read the audit log, back up everything.
- **Roles:** Admin 1 (owner) has global control. Admin 2 can view and edit only the companies assigned to them. View can only view and download.
- **Strict company isolation:** each company has its own database, encrypted with its own key.
- **Local sign-in:** no server and no Supabase. The owner account is created on first run.
- **Financial year:** after choosing a company the user picks a financial year (April to March). Month pickers, dashboards and reports are limited to it. Years can be closed (wages and filing become read-only) and reopened.
- **Owner ECR report:** for a wage month, each company's filed status, member count and member details (summary CSV and member-details CSV).
- **Audit log:** who did what, to which company, and when, for every sign-in, upload, edit, filing change, download, setting change and administration action.
- All existing features (Regular / Arrears / Supplement wages, superannuation rules, reports, 50,000 employees per company) are unchanged.

## EPFO Error Analysis (ECR Generator page)
Upload the error report (.txt) that EPFO gives after a failed ECR upload and get an Excel report of every error against every ECR row.
1. **ECR Generator > EPFO Error Analysis.** Choose the wage month, wage type and (optionally) one SBU.
2. **Upload EPFO Error TXT File**, then **Process Error File**. The page shows rows with errors, total errors (every error on every row) and distinct descriptions, then a table.
3. **Download Excel Report**: one line per ECR row in ascending order, `Error 1, Error 2, ...` columns added as needed, blank cells where a row has fewer errors, filters, frozen header, wide wrapped columns.
- Format read: a description followed by row numbers in `{2,5}` (or `[2,5]`) brackets. A leading `Error:` label and the colon before the bracket are dropped; the description itself is never reworded. Line breaks, extra spaces and tabs inside a description are collapsed to single spaces. The same description in several places is merged, and a row never shows the same error twice.
- **Row number = position in the ECR file** of the selected month and type (row 1 = first line; change "First ECR line is row number" if EPFO counts differently). This is used to show employee code, UAN, name and SBU, and to apply the SBU filter (rows of other SBUs are left out). Tick off "Add employee code..." for the plain Row + Errors layout. Rows beyond the ECR are kept, with blank member columns and a warning.
- Problems are shown, never skipped silently: empty or binary files, wrong extension, no brackets, invalid row numbers (letters, ranges, zero, decimals), empty brackets, unmatched brackets, missing descriptions, trailing text without row numbers.
- Read-only for company data: it saves nothing, works for Admin 2 and View users, uses only the open company's data, and is recorded in the audit log. No library is used; the .xlsx is written by `epfo-core.js`.

## Publish on GitHub Pages
1. Create a repository. **Use a repository (or custom domain) that is used only for this app** - see "Same-address caution" below.
2. Upload all files in this folder to the root: `index.html`, `styles.css`, `crypto.js`, `platform.js`, `epfo-core.js`, `app.js`, `epfo.js`, `ecr-adjust.js`, `owner.js`, `main.js`, `README.md`.
3. Settings > Pages > Deploy from a branch > `main` and `/ (root)` > Save.
4. Open the site address. Hard-refresh (Ctrl+F5) after any later update.

## First run
1. The site shows **Set up the owner account**. Choose a username and a password of at least 12 characters.
2. A **recovery key** is shown once. Save it offline. It is the only way to reset the owner password.
3. In the Owner console: **Companies > New company**, then **Users > New user**. Give each user the temporary password; they must change it at first sign-in.
4. Users sign in on the same page. A user with one company goes straight to the financial-year prompt; a user with several chooses a company first.

No password is stored in the code. The site's source is public, so a built-in password would be visible to everyone; the owner account is therefore created by you on first run.

## Upgrading from the previous version
Publish the new files at the **same site address**. On the first owner sign-in a banner offers **Import as a company**: your employees, wages, filing details and settings move into a new company. The old data is left untouched in the browser as a fallback. Export a backup from the old version first, as a precaution.

## Roles
| Action | Admin 1 (Owner) | Admin 2 | View |
| --- | --- | --- | --- |
| Create / deactivate companies, create users, reset passwords | Yes | No | No |
| Cross-company ECR report, audit log, platform backup | Yes | No | No |
| Open any company | Yes | Assigned companies only | Assigned companies only |
| Upload / edit employees, wages, filing, settings | Yes | Yes (open financial years) | No |
| Reset a company's data | Yes | No | No |
| View, download ECR / reports / backups | Yes | Yes | Yes |

Deactivated companies cannot be opened by Admin 2 or View users. The owner can still open them.

## How data is protected
- Every company has its own IndexedDB (`pfCompany_<id>`) and its own random AES-256-GCM key. All company data is stored encrypted.
- Passwords are stretched with PBKDF2-SHA256 (600,000 iterations). Each user has a key pair; the company key is sealed to each member's public key, so a user can only decrypt the companies assigned to them, even by reading the browser's storage directly.
- The audit log is sealed to the owner's public key: every user can add entries, only the owner can read them. Entries are hash-chained; **Owner > Audit log > Verify integrity** reports missing or altered entries.
- Roles are checked in one place before every save, in addition to hiding buttons.
- Sessions live in memory only and end after 30 minutes idle. Reloading the page asks for the password again.
- Five wrong passwords lock the account for 30 seconds, doubling each time.

## Limits you should know
- **Data lives in one browser on one device.** There is no server, so other computers do not see your companies. To move or share data, use **Owner > Account & backup > Download platform backup** and restore it on the other browser (it replaces what is there). Treat the backup as the master copy; do not edit in two browsers and merge.
- **Clearing site data deletes everything**, including the owner account. Download platform backups regularly. Safari may remove data of sites not visited for 7 days; use a backup routine.
- **A purely browser-based app cannot stop the person who controls the browser.** Encryption keeps one company's data away from another company's users, but someone who has the owner password, or who is signed in as owner on a shared computer, sees everything. A View user could, with developer tools on a computer that also holds the owner's browser profile, try to edit stored data; they cannot read other companies, and tampering with the audit trail is detected. For stronger guarantees across several offices, a server-backed version is needed.
- **Lost owner password and recovery key = company data cannot be recovered.**
- Unencrypted company backups (**Export backup** inside a company) are plain JSON files. Keep them private.
- **Same-address caution:** browser storage is shared by every site on the same address. All GitHub Pages sites under `yourname.github.io` share one origin, so another app on the same account could read the stored (encrypted) records and delete them. Use a dedicated repository on its own custom domain, or an organisation account used only for this app.
- Logos are shrunk to 256 px and stored in the browser (a few tens of KB each).
- Do not use the app in two tabs at once for the same company.

## Financial year
Financial years run April to March and are named like `2026-27`. Employees and settings belong to the company; wages, filing and reports belong to months, so they fall into a financial year automatically. Existing data creates the matching years. **Configuration > Financial years** adds, closes or reopens a year. A closed year blocks wage uploads and filing changes.

## Audit log
Recorded: sign-in and failed sign-ins, company opened, financial year selected, employee add / edit / remove / bulk change / upload, wage uploads, filing changes, superannuation marking, configuration changes, ECR / report / master / backup downloads and imports, data reset, and every owner action (companies, users, roles, password resets, activation). Employee audit entries mask UAN numbers.

## Owner ECR report
**Owner > ECR reports**: choose wage month, wage type and companies (empty = all). Preview shows filed status, filing and payment dates, TRRN, member count and total per company and type. Downloads: summary CSV, and member-details CSV (code, name, UAN, SBU, wages and each contribution).

## Employee master CSV
```csv
employee_code,employee_name,uan,sbu,date_of_birth,pension_member,superannuation
EMP001,Ramesh Kumar,100123456789,Ahmedabad,15-06-1985,Yes,No
```
Date of birth: `DD-MM-YYYY`, `DD/MM/YYYY`, `DD-Mon-YYYY` or `YYYY-MM-DD`. Re-uploading an existing code updates that employee; blank columns keep the current value.

## Regular / Supplement wage CSV
```csv
employee_code,gross_wages,pf_wages,vpf,ncp_days,refund_advances
EMP001,25000,15000,0,0,0
```

## Arrears wage CSV
```csv
employee_code,arrear_epf_wages,arrear_eps_wages,arrear_edli_wages
EMP001,5000,5000,5000
```
The arrears ECR has 8 `#~#` separated values: UAN, name, arrear EPF wages, arrear EPS wages, arrear EDLI wages, employee share, employer EPF share (employee share less EPS share), EPS share.

## Superannuation rule
- Age 58 is reached in a wage month if the 58th birthday is on or before the last day of that month.
- Superannuation YES and age reached: EPS wages and EPS are zero, the pension amount goes to employer EPF, remark `Superannuated`.
- Superannuation YES with no date of birth: treated as superannuated. YES but not yet 58: pension is calculated and a warning is shown.
- Superannuation NO but age reached: ECR download, copy and Filed status are blocked until corrected (one click marks them YES).
- The whole birthday month is treated as superannuated. Confirm this treatment for your establishment.

## Contribution calculations
Rounded to the nearest rupee per employee. MPF = PF wages x MPF rate (12%). EPS wages = min(PF wages, EPS ceiling) for pension members; EPS = EPS wages x 8.33%. Employer EPF = MPF - EPS. Employee EPF = MPF + VPF. EDLI wages = min(PF wages, EDLI ceiling). Admin and EDLI charges use the configured rates (0.5% each). Confirm rates and ceilings for your establishment before use.

## Penal damages (7Q interest and 14B damages)
On the ECR Generator page, the "Penal damages" panel takes a whole-rupee amount for **7Q - Interest** and **14B - Penal damages**, saved per wage month and wage type. They do not change the ECR text file. They appear as extra columns in the Return Report (with "Total Payable incl. 7Q and 14B") and in the TRRN-wise challan table. Challan Paid uses the amount you entered for the challan; if none is entered it is contributions and charges + 7Q + 14B.

## Contribution breakdown: hold, remove, remarks
- **Hold** keeps an employee listed but leaves them out of the ECR text, copy and download, the totals, the EPFO row mapping and all reports. **Unhold** puts them back.
- **Remove** deletes that employee's wage record for the selected month and type only (the employee master is untouched; upload the wage file again to bring them back).
- **Remarks** can be typed per employee. They show in the Employee Wise (Consolidated) report, the on-screen table, its CSV and the owner member detail. The automatic "Superannuated" remark is kept alongside.
- Held employees are listed on the Reports page under "On-hold employees" (CSV: On_Hold_Employees_...).
- View users and closed financial years cannot change any of this. Every change is written to the audit log.

### Bulk hold / delete file (CSV)
Use "Download template" in the breakdown panel, edit it and upload it with "Upload Hold/Delete file".
```csv
employee_code,status,remarks
EMP001,Hold,Waiting for documents
EMP002,Unhold,
EMP003,Delete,
EMP004,,Remark only
```
Status values: `Hold`, `Unhold`, `Delete` (or `Remove`). A blank status with a remark only updates the remark. Rows with an unknown code, unknown status, duplicate code or nothing to change are rejected with a reason, and the rest are applied; a rejected-rows CSV can be downloaded. Deletes ask for confirmation.

## Files
`index.html` page and screens, `styles.css` styles, `crypto.js` encryption helpers, `platform.js` accounts, roles, companies, audit and backups, `app.js` PF calculations and company screens, `owner.js` owner console, `main.js` sign-in flow and start-up, `epfo-core.js` EPFO error parser and Excel writer, `epfo.js` EPFO Error Analysis panel, `ecr-adjust.js` penal damages, hold/remove/remarks and the bulk hold file.

This tool prepares local files; it does not file with EPFO. Verify all outputs before submission.
