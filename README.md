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


## 2. System Architecture

GENESIS 2026 follows a layered architecture consisting of three major components: the **Frontend**, **Backend**, and **Database**. These layers work together to provide participants with a real-time virtual stock trading experience.

### Architecture Diagram

```mermaid
flowchart TB
    U(["Participant"])

    subgraph FE["FRONTEND — REACT + VITE"]
        direction TB
        UI["Student Dashboard"]
        subgraph FEATURES["Application Modules"]
            direction LR
            MW["Market Watchlist"]
            TT["Trading Terminal"]
            PH["Portfolio & Holdings"]
            TH["Transaction History"]
            LB["Live Leaderboard"]
        end
        STATE["Zustand State Management"]
        UI --> FEATURES
        FEATURES --> STATE
    end

    subgraph BE["BACKEND — FASTAPI"]
        direction TB
        AUTH["Authentication Service"]
        MARKET["Market Data Service"]
        TRADE["Trading Engine"]
        PORT["Portfolio Calculator"]
        LEADER["Leaderboard Service"]
        WS["WebSocket Manager"]
    end

    subgraph DB["DATABASE — POSTGRESQL"]
        direction TB
        DATABASE[("PostgreSQL")]
        subgraph TABLES["Data Entities"]
            direction LR
            USERS["Users & Wallets"]
            ORDERS["Orders & Transactions"]
            STOCKS["Companies & Prices"]
            HOLDINGS["Portfolio & Holdings"]
        end
        DATABASE --> TABLES
    end

    U --> UI
    STATE <--> AUTH
    STATE <--> MARKET
    STATE <--> TRADE
    STATE <--> PORT
    STATE <--> LEADER

    AUTH <--> DATABASE
    MARKET <--> DATABASE
    TRADE <--> DATABASE
    PORT <--> DATABASE
    LEADER <--> DATABASE

    MARKET --> WS
    TRADE --> WS
    WS -- "Live Market Updates" --> STATE

    classDef user fill:#102A43,stroke:#60A5FA,color:#FFFFFF,stroke-width:2px
    classDef frontend fill:#123B65,stroke:#38BDF8,color:#FFFFFF,stroke-width:1.5px
    classDef state fill:#075985,stroke:#7DD3FC,color:#FFFFFF,stroke-width:2px
    classDef backend fill:#172554,stroke:#3B82F6,color:#FFFFFF,stroke-width:1.5px
    classDef database fill:#1E3A8A,stroke:#93C5FD,color:#FFFFFF,stroke-width:2px
    classDef entities fill:#1D4ED8,stroke:#60A5FA,color:#FFFFFF
    classDef module fill:#164E63,stroke:#22D3EE,color:#FFFFFF

    class U user
    class UI frontend
    class MW,TT,PH,TH,LB module
    class STATE state
    class AUTH,MARKET,TRADE,PORT,LEADER,WS backend
    class DATABASE database
    class USERS,ORDERS,STOCKS,HOLDINGS entities

    style FE fill:#0B1F36,stroke:#38BDF8,stroke-width:2px,color:#E0F2FE
    style BE fill:#111D3B,stroke:#3B82F6,stroke-width:2px,color:#DBEAFE
    style DB fill:#102A56,stroke:#60A5FA,stroke-width:2px,color:#DBEAFE
    style FEATURES fill:#102D48,stroke:#22D3EE,color:#E0F2FE
    style TABLES fill:#173B75,stroke:#93C5FD,color:#DBEAFE
```

### Architecture Components

- **Participant Layer:** Provides students access to the virtual trading platform.
- **Frontend Layer:** Built with React and Vite, it provides the trading dashboard, market watchlist, trading terminal, portfolio, transaction history, and leaderboard. Zustand manages frontend application state.
- **Backend Layer:** Built with FastAPI, it handles authentication, market data, trade execution, portfolio calculations, leaderboard services, and WebSocket communication.
- **Database Layer:** PostgreSQL stores application data, including users, virtual wallets, companies, market prices, orders, transactions, and portfolio holdings.
- **Real-Time Communication:** The WebSocket Manager delivers live market updates to the frontend, keeping the participant interface synchronized with market activity.

### Application Workflow

1. Participants access the platform through the student dashboard.
2. The frontend communicates with backend services to retrieve market and account information.
3. Participants submit trading orders through the Trading Terminal.
4. The Trading Engine processes trading operations and interacts with the database.
5. Portfolio and leaderboard services provide updated performance information.
6. WebSocket communication delivers real-time market updates to the frontend.

This layered architecture separates user interaction, business logic, data persistence, and real-time communication, making the application easier to maintain and extend.
