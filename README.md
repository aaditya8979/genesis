# GENESIS 2026 — Virtual Stock Market Simulation

GENESIS 2026 is a virtual stock market simulation where participants experience the excitement of stock trading using virtual money. Players can explore companies, track market movements, buy and sell stocks, manage their portfolios, and compete with other participants.

## 🎯 How to Play

1. **Login** – Enter the game using your registered credentials.
2. **Get Virtual Capital** – Start with ₹25,000 in virtual money.
3. **Explore the Market** – Browse available companies and monitor their stock prices.
4. **Place Orders** – Buy, sell, short, or cover stocks based on your strategy.
5. **Manage Your Portfolio** – Track holdings, available cash, profit and loss.
6. **Compete** – Compare your portfolio performance on the live leaderboard.

## ✨ Key Features

- **Virtual Trading:** Trade without using real money.
- **Live Market Updates:** Follow changing stock prices.
- **Interactive Trading Terminal:** Access charts, watchlists and order controls.
- **Portfolio Management:** Monitor investments, holdings and performance.
- **Transaction History:** Review executed trades.
- **Live Leaderboard:** Compare performance with other participants.
- **Admin-Controlled Market Events:** Market scenarios and price movements can be managed during the simulation.

## 🔄 Game Flow

```mermaid
flowchart TD
    A[Login] --> B[₹25,000 Virtual Wallet]
    B --> C[Explore Stock Market]
    C --> D[Buy / Sell / Short / Cover]
    D --> E[Manage Portfolio]
    E --> F[Track Profit & Loss]
    F --> G[Live Leaderboard]
```

## 🛠️ Technology Stack

- **Frontend:** React, Vite, TypeScript, Tailwind CSS
- **Backend:** FastAPI
- **Database:** PostgreSQL
- **State Management:** Zustand
- **Charts:** TradingView Lightweight Charts
- **Real-Time Updates:** WebSockets
- **Deployment:** Vercel and backend hosting infrastructure

## 📌 Important Note

GENESIS 2026 is an educational stock market simulation. All trading activities use virtual money and do not involve real financial transactions.

---

**GENESIS 2026 — Learn. Trade. Compete.**


## System Architecture

```mermaid
flowchart TB
    subgraph USER["Participant Layer"]
        A["Student / Participant"]
        B["Login & Authentication"]
        C["Trading Dashboard"]
    end

    subgraph FRONTEND["Frontend — React + Vite"]
        D["Market Watchlist"]
        E["Trading Terminal"]
        F["Portfolio & Holdings"]
        G["Transaction History"]
        H["Live Leaderboard"]
        I["Zustand State Management"]
    end

    subgraph BACKEND["Backend — FastAPI"]
        J["Authentication Service"]
        K["Trading Engine"]
        L["Market Data Service"]
        M["Portfolio Calculator"]
        N["Leaderboard Service"]
        O["WebSocket Manager"]
    end

    subgraph DATA["Data Layer"]
        P[("PostgreSQL Database")]
        Q["Users & Wallets"]
        R["Orders & Transactions"]
        S["Companies & Market Prices"]
        T["Portfolio & Holdings"]
    end

    A --> B
    B --> J
    J --> C
    C --> D
    C --> E
    C --> F
    C --> G
    C --> H

    D --> I
    E --> I
    F --> I
    G --> I
    H --> I

    I <--> K
    I <--> L
    I <--> M
    I <--> N

    J --> P
    K --> P
    L --> P
    M --> P
    N --> P

    P --- Q
    P --- R
    P --- S
    P --- T

    L --> O
    K --> O
    O -- "Real-time Updates" --> I
```

### Core Application Flow

1. Participants authenticate and access their virtual trading dashboard.
2. The market watchlist displays available companies and market prices.
3. Participants place BUY, SELL, SHORT, or COVER orders through the trading terminal.
4. The backend processes trading operations and updates portfolio data.
5. Market updates are delivered through WebSockets.
6. Portfolio performance and leaderboard rankings reflect the latest available data.

**Note:** This diagram represents the high-level application architecture, not a complete API or database schema.
