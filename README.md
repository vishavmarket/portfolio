# Portfolio Tracker

A password-protected tracker for Indian stocks, ETFs and mutual funds.
The website is in `docs/`. Holdings and prices are stored encrypted on the `data` branch.

## One-time setup

1. **Merge** the pull request that adds this code.
2. **Website:** Settings → Pages → Source "Deploy from a branch" → branch `main`, folder `/docs` → Save.
   The site appears at `https://<username>.github.io/portfolio/` after a few minutes.
3. **Token:** your profile picture → Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token.
   - Repository access: only this repository.
   - Permissions: **Contents: Read and write**, **Actions: Read and write**.
   - Note the expiry date; create a new token when it lapses.
4. **First visit:** open the website, choose a password, paste the token and pick your `.xlsx` sheet.
5. **Robot:** repository Settings → Secrets and variables → Actions → New repository secret.
   Name `PORTFOLIO_PASSWORD`, value: the same password.
6. Press **Refresh** on the website.

## Daily use

- Prices update automatically around 7:07 PM and NAVs around 11:37 PM India time on weekdays.
  GitHub may start these late.
- Buy, Sell, Split / bonus and Edit save at once. Selling takes the oldest lots at that broker first.

## Features added later

- Menu: Stocks (My stocks, Chart, Strength, Sectors, Ledger, Platform summary, Sold, Dividends, Journal), Mutual Funds (My MF, Active SIPs, Summary), Additional investments, Total investments (Total, Report), Goals, Tax (Total, Stocks, Mutual funds), Help. Tax sets losses against gains by the Income-tax rules and shows short-term tax, long-term tax, cess and the total.
- Edit any stock lot, sale or sector, including charges, remarks, stop loss and serial number. Charts of money invested against value for shares and funds. Goals with target year and the SIP needed.
- Every table heading sorts when clicked (click again to reverse). Every share has a TradingView chart link.
- **Platforms** tab: record money added to or taken out of each trading account. It then shows cash left, account value, profit, return on money added and XIRR per account, plus booked profit by year.
- **Strength** tab: the robot calculates each share's return and relative strength against the Nifty 50 from daily closing prices (`strength.enc` on the `data` branch).
- **Sectors** tab: sectors come from a file you keep in the repository, `docs/classification.csv` (or `.xlsx`) with columns Symbol, Macro, Sector, Industry, Basic Industry. It contains public market information only, never your holdings.
- **Mutual Funds** tab: summary, SIP calendar, categories, transactions, statement import (CSV or xlsx), redemptions with tax.
- **Buy a stock** form with broker, strategy, stop loss, target and notes. Installable as an app (see the Help tab).

## Safety

- Never commit your sheet, statements, password or token.
- Anyone can download the encrypted files, so use a long password that you use nowhere else.
- A forgotten password cannot be recovered. Keep your original sheet and download a backup (Settings) now and then.
- Tax figures are estimates, not advice.
