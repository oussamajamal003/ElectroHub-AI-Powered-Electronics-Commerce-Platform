<p align="center">
  <img src="docs/assets/readme/electrohub-banner.svg" alt="ElectroHub — AI-powered electronics commerce platform" width="100%">
</p>

<h1 align="center">ElectroHub</h1>

<p align="center">
  An electronics storefront and operations platform built around trustworthy commerce workflows,
  visual product discovery, and a separately deployable AI service.
</p>

<p align="center">
  <a href="https://github.com/oussamajamal003/ElectroHub-AI-Powered-Electronics-Commerce-Platform/actions/workflows/ci.yml"><img src="https://github.com/oussamajamal003/ElectroHub-AI-Powered-Electronics-Commerce-Platform/actions/workflows/ci.yml/badge.svg?branch=develop" alt="CI workflow"></a>
  <a href="https://github.com/oussamajamal003/ElectroHub-AI-Powered-Electronics-Commerce-Platform/actions/workflows/release-vercel-render.yml"><img src="https://github.com/oussamajamal003/ElectroHub-AI-Powered-Electronics-Commerce-Platform/actions/workflows/release-vercel-render.yml/badge.svg?branch=develop" alt="Vercel and Render release workflow"></a>
  <img src="https://img.shields.io/badge/Node.js-22.19.0-339933?logo=nodedotjs&logoColor=white" alt="Node.js 22.19.0">
  <img src="https://img.shields.io/badge/Python-3.11.4-3776AB?logo=python&logoColor=white" alt="Python 3.11.4">
  <img src="https://img.shields.io/badge/Payments-Stripe%20Test%20Mode-635BFF?logo=stripe&logoColor=white" alt="Stripe Test Mode">
</p>

ElectroHub is a full-stack electronics commerce platform in a TypeScript and Python monorepo. Customers can find products through a rich catalog and image search, manage a cart and wishlist, check out with **Stripe Test Mode**, and follow order and delivery updates. Store operators get protected tools for catalog, inventory, orders, deliveries, customers, recommendations, and analytics.

The system keeps commerce decisions in the Node.js backend. A separate FastAPI service handles model-backed image similarity and recommendation work when its model artifacts and vector index are available. The current protected production release deploys the React frontend to Vercel and the Express backend to Render, backed by Supabase PostgreSQL. The AI service is not included in that release workflow.

> **Payment and release scope:** Stripe is configured for Test Mode; this project does not process real customer payments. Repository workflows describe deployment automation, not proof that a particular deployment or external provider is currently healthy.

## Contents

- [Product at a glance](#product-at-a-glance)
- [Customer experience](#customer-experience)
- [Customer screenshots](#customer-screenshots)
- [Administration](#administration)
- [Admin screenshots](#admin-screenshots)
- [AI-powered discovery](#ai-powered-discovery)
- [Architecture](#architecture)
- [Customer commerce journey](#customer-commerce-journey)
- [Administrator operations](#administrator-operations)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Roadmap](#roadmap)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Testing and quality](#testing-and-quality)
- [Security principles](#security-principles)
- [Deployment and CI/CD](#deployment-and-cicd)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## Product at a glance

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Discover and evaluate</h3>
      <p>Browse featured products and categories, search with suggestions, narrow results with filters, and inspect images, specifications, price, reviews, and stock before choosing.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Find products visually</h3>
      <p>Upload a reference image or use a supported device camera. The backend brokers similarity search through the separate AI service and returns matching catalog products when the model and index are ready.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Shop with server-side checks</h3>
      <p>Keep a cart and wishlist, enter shipping details, and submit checkout. The backend rechecks ownership, prices, shipping, and available inventory before an order can be committed.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Operate the store</h3>
      <p>Give administrators dedicated, role-checked workflows for catalog and media, stock, order fulfillment, delivery updates, customers, recommendation settings, and business analytics.</p>
    </td>
  </tr>
</table>

## Customer experience

The customer flow connects product discovery to post-purchase support:

- **Storefront and catalog:** A responsive electronics storefront presents featured content, product cards, and category navigation. Search supports suggestions, filters such as category, brand, price, and availability, sorting, and paginated results.
- **Product details:** Product pages bring together product imagery, specifications, price, review information, and current stock so customers can make an informed choice.
- **Image search and recommendations:** Search with an uploaded or camera-captured image. Similar-item and recommendation sections use model-backed embeddings when available; clearly identified catalog, popularity, or merchandising fallbacks cover supported recommendation cases.
- **Cart and wishlist:** Customers can adjust quantities, remove items, and save products. The backend remains authoritative for cart ownership and checkout totals; the browser cannot set trusted prices or stock.
- **Sign-in and account:** Customer registration, sign-in, email verification, session refresh, profile settings, saved products, order history, and order details connect account activity in one place. Customer registration cannot create an administrator.
- **Checkout and orders:** A protected checkout collects shipping details and uses Stripe Test Mode. Customers can review confirmation, payment and fulfillment state, order documents where available, and their order history.
- **About, contact, and delivery:** The static About page introduces ElectroHub and links visitors back to product discovery. The Contact page submits a validated message to the configured store support address, with a controlled administrator fallback when no valid address is configured. Customers can track delivery progress and, when coordinates are available, view a Leaflet map using OpenStreetMap tiles; Socket.IO carries live status and location updates.
- **Usability:** Customer and admin interfaces include responsive layouts, keyboard and focus support, loading/skeleton, empty, and error states, and reduced-motion considerations. Automated accessibility checks are engineering checks, not a certification.

## Customer screenshots

These are the nine supplied application screenshots. Personal identity fields and account initials are blurred only in the public gallery copies; the original local screenshots are retained unchanged.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Customer-homepage.png" alt="ElectroHub customer homepage with the storefront hero and shopping navigation" width="100%">
      <p align="center"><sub>Storefront homepage</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Product-catalog.png" alt="Customer product catalog with search, filters, category sorting, and product cards" width="100%">
      <p align="center"><sub>Product discovery</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Product-details.png" alt="Product detail page showing a product gallery, specifications context, price, stock, and purchase actions" width="100%">
      <p align="center"><sub>Product details</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Cart-checkout.png" alt="Shopping cart with product quantities, item availability, order summary, and checkout action" width="100%">
      <p align="center"><sub>Cart and checkout entry</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/assets/screenshots/README/Customer-dashboard-redacted.png" alt="Customer account dashboard with profile, orders, wishlist, delivery tracking, and account settings; identity details blurred" width="75%">
      <p align="center"><sub>Customer account overview · identity details blurred</sub></p>
    </td>
  </tr>
</table>

## Administration

Administrator access is separate from customer registration. Admin routes require backend-enforced administrator authorization; the console also includes MFA and session security controls. Administrator provisioning is controlled through the existing owner/team workflow rather than a public admin registration form.

- **Dashboard and analytics:** Review store KPIs and trends for paid revenue, orders, sellable products, customers, fulfillment, and catalog activity. Analytics pages provide additional reporting for sales, products, categories, inventory, recommendations, and image-search activity where data is available.
- **Catalog and media:** Create, edit, publish, and unpublish products; manage product media; and maintain categories. Product media is stored through the configured Supabase Storage integration.
- **Inventory:** Search and filter stock by availability, see low-stock and out-of-stock states, and update quantities. Writes are checked against the quantity read so concurrent sales are not overwritten.
- **Orders, payments, and delivery:** Review orders and their payment state, apply supported order/fulfillment transitions, manage deliveries, and send live delivery progress to connected customers. Payment status is derived from backend/provider state; the admin UI is not a substitute for provider verification.
- **Customers and recommendations:** Review customer records and configure supported recommendation sections, merchandising, and related analytics.
- **Store and team security:** Configure store/contact and shipping settings, review notifications, manage administrator invitations and access within owner permission boundaries, and use administrator profile, MFA, and session controls.
- **Documents:** Order and payment document generation is handled by backend order-document workflows; availability depends on the order and supported document type.

Delivery simulation controls are restricted to supported development/demo contexts. The project does not claim integration with a real-world carrier network.

## Admin screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Admin-overview-redacted.png" alt="Administrator dashboard with revenue, orders, sellable products, customer KPIs, and fulfillment chart; account initials blurred" width="100%">
      <p align="center"><sub>Operations overview</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Product-management-redacted.png" alt="Administrator product management table with category, price, stock, and publishing filters; account initials blurred" width="100%">
      <p align="center"><sub>Product management</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Inventory-management-redacted.png" alt="Administrator inventory view with stock health summaries, filters, and sellable quantities; account initials blurred" width="100%">
      <p align="center"><sub>Inventory controls</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/README/Admin-team-permissions-redacted.png" alt="Administrator settings page for team invitations, owner access, and two-step verification; personal identity details blurred" width="100%">
      <p align="center"><sub>Administrator team and access</sub></p>
    </td>
  </tr>
</table>

## AI-powered discovery

The AI service is a separate Python/FastAPI application. It does not own authentication, pricing, cart, orders, payments, or inventory; the Express backend remains the authority for those decisions.

- **Image similarity:** The current encoder path uses a SigLIP 2 vision tower with a projection to 256-dimensional, normalized image embeddings. PyTorch and torchvision run inference; versioned model artifacts use <code>safetensors</code>.
- **Vector retrieval:** Catalog image embeddings are versioned in a PostgreSQL <code>pgvector</code> index. The AI data-access path is restricted to the AI vector projection rather than commerce, identity, or payment tables.
- **Catalog media sync:** Product media changes feed the embedding synchronization workflow. Customer query images are processed ephemerally for search and are not retained as product media.
- **Recommendation modes:** Similar products and supported “you may also like”/personalized results can use embedding retrieval. Personalized results require applicable customer consent and sufficient activity. Co-purchase and measured-popularity sections use their corresponding commerce/analytics data rather than pretending to be trained-model output.
- **Readiness and fallback:** Model artifacts and an active compatible index must be provisioned for model-backed features. If recommendation inference is unavailable or data is insufficient, the backend uses its explicit category, popularity, merchandising, or new-arrival fallback paths where supported. Image search reports its service/readiness failure instead of silently claiming a model result.

The repository also contains model training, evaluation, artifact verification, and indexing tools. Those tools and artifacts are separate from the current Vercel/Render production release.

## Architecture

The browser talks to the Express API for application data. Prisma connects the backend to Supabase PostgreSQL; the browser has no direct database connection. The AI service has a separate, restricted vector-index connection.

```mermaid
flowchart LR
  Browser["React + TypeScript<br/>Customer and admin UI<br/>Vercel"]
  API["Node.js + Express + TypeScript<br/>REST API and Socket.IO<br/>Render"]
  DB[("Supabase PostgreSQL<br/>Prisma commerce data<br/>pgvector index")]
  Media[("Supabase Storage<br/>Product media")]
  AI["Separate FastAPI service<br/>PyTorch + SigLIP 2"]
  Stripe["Stripe Test Mode"]
  Brevo["Brevo"]
  Mail["Transactional email outbox worker"]
  OSM["OpenStreetMap tiles"]
  Actions["GitHub Actions<br/>CI and protected release"]
  GHCR["GitHub Container Registry"]
  Vercel["Vercel"]
  Render["Render"]

  Browser -->|"HTTPS REST"| API
  Browser <-->|"Socket.IO delivery events"| API
  API -->|"Prisma queries and transactions"| DB
  API -->|"Upload and media operations"| Media
  Browser -->|"Catalog media URLs"| Media
  API -->|"Authenticated internal requests"| AI
  AI -->|"Restricted read-only vector search"| DB
  API -->|"Create, verify, capture, cancel"| Stripe
  Browser <-->|"Stripe.js Test Mode confirmation"| Stripe
  Stripe -->|"Signed webhook events"| API
  API -->|"Enqueue transactional events"| DB
  DB -->|"Worker claims queued events"| Mail
  Mail -->|"Transactional send"| Brevo
  Browser -->|"Map tiles via Leaflet"| OSM
  Actions -->|"Prebuilt frontend artifact"| Vercel
  Actions -->|"Build and publish backend image"| GHCR
  GHCR -->|"Digest-pinned backend deployment"| Render
```

**Production release boundary:** The protected Vercel/Render release workflow builds and deploys the frontend and backend. The FastAPI AI service is a separate application and is excluded from that current release workflow; AI behavior in a production environment requires its own separately configured service and model/index readiness. Some older infrastructure files describe a previous VPS/Nginx path and are not the current release architecture.

### Customer commerce journey

The payment flow uses manual authorization and server-controlled capture in Stripe Test Mode. Checkout validation and inventory decisions remain on the backend.

```mermaid
flowchart LR
  A["Browse, search, or image search"] --> B["Product details"]
  B --> C["Backend-owned cart and wishlist"]
  C --> D["Checkout: validate customer, shipping, prices, and stock"]
  D --> E["Stripe Test Mode card confirmation"]
  E --> F["Backend verifies authorization and commits order/inventory"]
  F --> G["Backend captures and reconciles payment"]
  G --> H["Confirmation, order history, and supported documents"]
  H --> I["Delivery status and map updates"]
  F --> J["Transactional email outbox"]
  J --> K["Brevo provider"]
  I <-->|"Socket.IO when connected"| L["Customer tracking page"]
```

If authorization, stock, or provider state cannot be verified, the backend keeps the attempt in a recoverable state or refuses the transition; a browser redirect alone is never treated as proof of payment.

### Administrator operations

```mermaid
flowchart LR
  A["Administrator sign-in"] --> B["Backend role, MFA, and session checks"]
  B --> C["Protected admin API"]
  C --> D["Catalog, inventory, orders, customers, deliveries"]
  C --> E["Recommendations, analytics, and store settings"]
  D --> F[("Supabase PostgreSQL and Storage")]
  E --> F
  C --> G["Delivery state events"]
  G --> H["Customer tracking via Socket.IO"]
```

## Technology stack

<p>
  <img src="https://img.shields.io/badge/Frontend-React%20%2B%20TypeScript-2563EB" alt="React and TypeScript">
  <img src="https://img.shields.io/badge/UI-Vite%20%2B%20SCSS-646CFF" alt="Vite and SCSS">
  <img src="https://img.shields.io/badge/API-Express%20%2B%20Prisma-2F6F4E" alt="Express and Prisma">
  <img src="https://img.shields.io/badge/Data-Supabase%20PostgreSQL-3FCF8E" alt="Supabase PostgreSQL">
  <img src="https://img.shields.io/badge/AI-FastAPI%20%2B%20PyTorch-009688" alt="FastAPI and PyTorch">
  <img src="https://img.shields.io/badge/Quality-Vitest%20%2B%20Playwright-2EAD33" alt="Vitest and Playwright">
  <img src="https://img.shields.io/badge/Delivery-Docker%20%2B%20GitHub%20Actions-2088FF" alt="Docker and GitHub Actions">
  <img src="https://img.shields.io/badge/Hosting-Vercel%20%2B%20Render-111111" alt="Vercel and Render">
</p>

Library version ranges are managed by the lockfile.

| Area | Technologies and role |
|---|---|
| **Frontend** | React, TypeScript, Vite, SCSS, CSS Modules, React Router, TanStack React Query, Radix UI, Lucide React, Framer Motion, Zod |
| **Backend** | Node.js, Express, TypeScript, REST APIs, request validation, middleware, controllers, services, Prisma data access |
| **Database and media** | Supabase PostgreSQL, Prisma migrations, <code>pgvector</code> for AI embeddings, Supabase Storage for configured product media |
| **AI service** | Python, FastAPI, Pydantic, PyTorch, torchvision, SigLIP 2 image embeddings, <code>safetensors</code>, PostgreSQL <code>pgvector</code> retrieval |
| **Commerce and realtime** | Stripe Test Mode, Brevo transactional email, Socket.IO, Leaflet, OpenStreetMap |
| **Engineering and delivery** | Docker, GitHub Actions, Vitest, Playwright, Storybook, ESLint, TypeScript checks, Vercel, Render, GHCR |

**Pinned local runtime:** Node.js <code>22.19.0</code>; npm <code>&gt;=10.9.3 &lt;12</code>; Python <code>3.11.4</code> for the AI service. The AI package declares Python <code>&gt;=3.11</code>.

## Repository structure

```text
.
├── apps/
│   ├── frontend/              # React customer and admin application
│   ├── backend/               # Express API, services, Prisma schema and migrations
│   └── ai-service/            # Separate FastAPI inference and embedding tools
├── docs/
│   ├── 01_Project Foundation/
│   ├── 02_Design/
│   ├── 03_Architecture/
│   ├── 04_Engineering Standards/
│   ├── 05_Features/
│   ├── 06_Database/
│   ├── 07_AI/
│   ├── 08_Quality/
│   ├── 09_Deployment/
│   ├── 10_Operations/
│   ├── 11_Workflow/
│   ├── ADR/
│   └── assets/
├── infrastructure/            # Deployment and container configuration, including historical material
├── packages/
├── scripts/                    # Development runtime, release, and configuration validation tools
├── .github/workflows/          # CI, migration, security, and protected release workflows
├── docker-compose.yml          # Local multi-service Compose configuration
├── render.yaml                 # Render service blueprint
├── vercel.json                 # Vercel frontend configuration
├── package.json                # Node workspaces and root scripts
├── package-lock.json
├── .nvmrc
├── .python-version
├── README.md
└── LICENSE
```

## Roadmap

This table summarizes the seven phases in the [project roadmap](<docs/01_Project Foundation/ROADMAP.md>). It describes project evolution; it is not a claim that every task in each phase is complete.

| Phase | Name | What it establishes |
|---|---|---|
| **00** | Project Foundation | Product and architecture documentation, repository structure, engineering standards, and workflow |
| **01** | Design & UI Foundation | Figma direction, design system, shared components, and responsive frontend foundation |
| **02** | Core Platform | Backend, database, authentication and OTP, product, search, and API foundations |
| **03** | Commerce | Catalog, cart, wishlist, inventory, checkout, Test Mode payments, orders, transactional email, and PDFs |
| **04** | AI & Real-Time Features | FastAPI service, image search, recommendations, media embeddings, maps, and Socket.IO delivery |
| **05** | Admin & Advanced Features | Admin operations, analytics, delivery management, and experience polish |
| **06** | Testing, CI/CD & Production Release | Automated and end-to-end testing, cross-browser and accessibility QA, CI/CD, deployment, and documentation |

## Getting started

### Prerequisites

- **Node.js 22.19.0** and **npm 10.9.3 or newer within the <code>&lt;12</code> range** for the frontend, backend, and root scripts.
- **Python 3.11.4** for local AI-service work.
- A development PostgreSQL database configured according to the repository's database and environment runbooks.
- The **Stripe CLI** and approved Test Mode configuration for supervised checkout; Docker is used for optional Compose/container workflows.
- Provider credentials of your own for integrations you choose to exercise.

### Install and configure

Clone the repository and install the Node workspaces:

```powershell
git clone https://github.com/oussamajamal003/ElectroHub-AI-Powered-Electronics-Commerce-Platform.git
cd ElectroHub-AI-Powered-Electronics-Commerce-Platform
npm ci
```

Create ignored local environment files from the checked-in templates:

```powershell
Copy-Item apps/backend/.env.example apps/backend/.env.local
Copy-Item apps/frontend/.env.example apps/frontend/.env.local
```

Configure your own approved development database, authentication/session settings, any frontend origin required by the selected profile, and Stripe **Test Mode** values for checkout work. Product-media storage and other provider credentials are optional unless you are exercising those integrations. Do not commit environment files or paste credentials into issues or documentation. Follow the [database migration guide](<docs/06_Database/MIGRATIONS.md>) before connecting a new or disposable database; do not substitute an undocumented schema push.

### Recommended supervised development runtime

For the long-lived checkout session, use the repository's supervised runtime. It owns the approved frontend/backend session and validates its database and payment prerequisites before enabling checkout:

```powershell
npm run dev:stack:supervised
npm run dev:stack:doctor
npm run dev:stack:status
npm run dev:stack:stop
```

Keep the first command running while using the application at <code>http://localhost:3000</code>; the API and Swagger UI use port <code>5000</code>. <code>doctor</code> and <code>status</code> are read-only checks. The default supervised profile keeps commerce email dispatch disabled. See [DEVELOPMENT_RUNTIME.md](<docs/11_Workflow/DEVELOPMENT_RUNTIME.md>) for safe reuse, Stripe Test Mode checkout behavior, optional email profiles, and recovery rules.

For non-checkout frontend or backend work, the repository also provides <code>npm run dev:frontend</code> and <code>npm run dev:backend</code>. Use the supervised profile when testing the approved checkout flow.

### Optional AI service

The AI service is developed separately from the Node workspaces. Install its Python requirements and start the API when you have configured the service and its required model/index resources:

```powershell
cd apps/ai-service
python -m venv .venv
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Use the service's <code>.env.example</code> as a local template. Model artifacts are provisioned separately and are not committed; without a compatible artifact and active vector index, model-backed capabilities report not-ready. This command starts a development service and does not deploy it.

## Configuration

| Configuration group | When it is needed | Guidance |
|---|---|---|
| **Local required** | Frontend/backend development and database access | Copy the service <code>.env.example</code> templates to ignored local files and configure your own development database and authentication/session settings; set service-specific origins when required by your selected profile. |
| **Stripe Test Mode** | Checkout acceptance work | Use only test credentials and the supervised runtime's documented preflight. No live payment mode is described here. |
| **Optional providers** | Email, Google sign-in, product-media storage, AI, map tiles, or browser push | Configure only the providers you intend to test. Provider acceptance or a configured key does not prove end-user delivery. |
| **AI model resources** | Image similarity and embedding recommendations | Obtain approved model artifacts out of band and configure a compatible active <code>pgvector</code> index. Do not place artifacts or private URLs in Git. |
| **Production-only** | Protected release workflow | Production values are managed by the deployment providers and GitHub environments; do not copy them into local files or repository documentation. |

See [environment variables and service configuration](<docs/10_Operations/ENVIRONMENT_VARIABLES.md>) and the [development environment runbook](<docs/10_Operations/DEV_ENVIRONMENT_RUNBOOK.md>) for the current service-specific requirements.

## Testing and quality

The repository contains Vitest unit/integration suites, Playwright browser journeys, Python tests for the AI service, Docker validation, and GitHub Actions quality/security workflows.

Common root commands:

```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm run test:runtime
npm run audit:ci
```

Useful focused suites include <code>npm run test:e2e --workspace=@electrohub/frontend</code> and <code>python -m pytest apps/ai-service/tests</code> after installing the AI development requirements. CI also validates container builds and configured browser workflows. Check each command's prerequisites and the workflow files for the applicable database, browser, or Docker setup.

Automated accessibility checks support QA but do not establish WCAG certification. A workflow definition or a local build is not evidence that every CI run or production deployment passed.

## Security principles

- **The backend is the trust boundary.** It verifies authentication, customer ownership, administrator role, permissions, request input, cart contents, prices, stock, and payment state.
- **Sessions and privileged access are protected.** Customer refresh-token lifecycle and verification flows are handled server-side; administrator MFA, session controls, and owner/team permission checks are separate from public customer registration.
- **Commerce transitions are guarded.** Checkout revalidates current product and shipping data. Inventory/order updates use database transactions and concurrency checks. Stripe webhooks are signature-verified and payment operations are idempotent and reconciled against provider state.
- **AI has limited authority.** The AI API is an internal service boundary. Its vector access is restricted; it cannot decide prices, ownership, inventory, or payment outcomes.
- **Uploads and customer privacy matter.** Product media follows the configured storage and validation flow. Customer image-search uploads are transient and are not retained as catalog images.
- **Provider outcomes are distinct.** Brevo accepting a transactional request does not prove delivery to an inbox; payment redirects do not prove payment success.
- **Quality signals are reported honestly.** Tests, accessibility tooling, and deployment checks have defined scope and are not certifications or guarantees.

More detail: [security operations](<docs/10_Operations/SECURITY.md>), [authentication](<docs/05_Features/AUTHENTICATION.md>), [payments](<docs/05_Features/PAYMENTS.md>), and [database migrations](<docs/06_Database/MIGRATIONS.md>).

## Deployment and CI/CD

The current protected production release is defined by repository configuration:

1. **GitHub Actions CI** runs the configured checks for changes, including type/build, tests, database-backed jobs, Docker validation, browser checks, and security workflows. Exact branch protection and required-check state are external GitHub settings.
2. **The release workflow validates an exact <code>develop</code> source SHA**, checks the applicable prior CI/release gates, and builds the Vercel frontend output and backend container from that source.
3. **Release artifacts are traceable.** The workflow publishes the backend image to GHCR, creates a release manifest, and verifies build provenance/attestations before deployment.
4. **Frontend and backend deploy separately.** The prebuilt React frontend is deployed through Vercel. Render is switched to the digest-pinned backend image, followed by configured deployment/health verification.
5. **Supabase PostgreSQL remains authoritative.** Database migrations and release safeguards are handled through the repository's migration and production workflows.

The protected Vercel/Render workflow does **not** deploy <code>apps/ai-service</code>. The repository also contains older VPS/Nginx deployment material and a Render blueprint entry for the AI service; those do not make the AI service part of this current release workflow. Deployment configuration is not a claim that a deployment is currently healthy.

See [Vercel/Render CI/CD](<docs/09_Deployment/VERCEL_RENDER_CICD.md>), the [deployment workflow](<docs/09_Deployment/DEPLOYMENT_WORKFLOW.md>), [GitHub Actions documentation](<docs/09_Deployment/GITHUB_ACTIONS.md>), and the [production release readiness report](<docs/09_Deployment/PRODUCTION_RELEASE_READINESS_2026-12-01.md>).

## Documentation

The root README is the entry point; the links below lead to the deeper design and operational references.

| Topic | Start here |
|---|---|
| **Project foundation** | [Vision](<docs/01_Project Foundation/PROJECT_VISION.md>), [structure](<docs/01_Project Foundation/PROJECT_STRUCTURE.md>), [technology stack](<docs/01_Project Foundation/TECH_STACK.md>), [roadmap](<docs/01_Project Foundation/ROADMAP.md>) |
| **System architecture** | [System overview](<docs/03_Architecture/SYSTEM_ARCHITECTURE.md>), [frontend](<docs/03_Architecture/FRONTEND_ARCHITECTURE.md>), [backend](<docs/03_Architecture/BACKEND_ARCHITECTURE.md>), [database](<docs/03_Architecture/DATABASE_ARCHITECTURE.md>) |
| **Customer and admin features** | [Catalog](<docs/05_Features/PRODUCT_CATALOG.md>), [search](<docs/05_Features/SEARCH.md>), [image search](<docs/05_Features/IMAGE_SEARCH.md>), [cart](<docs/05_Features/CART.md>), [checkout](<docs/05_Features/CHECKOUT.md>), [orders](<docs/05_Features/ORDERS.md>), [delivery](<docs/05_Features/DELIVERY_TRACKING.md>), [admin console](<docs/05_Features/ADMIN.md>) |
| **Database and data model** | [Prisma schema](<docs/06_Database/PRISMA_SCHEMA.md>), [ERD](<docs/06_Database/ERD.md>), [migrations](<docs/06_Database/MIGRATIONS.md>), [AI vector index](<docs/06_Database/AI_VECTOR_INDEX.md>) |
| **AI and recommendations** | [AI architecture](<docs/03_Architecture/AI_ARCHITECTURE.md>), [FastAPI service](<docs/07_AI/FASTAPI.md>), [image model flow](<docs/07_AI/MODEL_FLOW.md>), [recommender](<docs/07_AI/RECOMMENDER.md>) |
| **Testing and quality** | [Testing guide](<docs/08_Quality/TESTING.md>), [integration testing](<docs/08_Quality/INTEGRATION_TESTING.md>), [E2E](<docs/08_Quality/E2E.md>), [accessibility](<docs/08_Quality/ACCESSIBILITY.md>), [release checklist](<docs/08_Quality/RELEASE_CHECKLIST.md>) |
| **Deployment and infrastructure** | [Deployment architecture](<docs/03_Architecture/DEPLOYMENT_ARCHITECTURE.md>), [Vercel/Render CI/CD](<docs/09_Deployment/VERCEL_RENDER_CICD.md>), [production](<docs/09_Deployment/PRODUCTION.md>), [Docker](<docs/09_Deployment/DOCKER.md>), [AI release boundary](<docs/09_Deployment/TASK_06.3D_AI_RELEASE_VERIFICATION.md>) |
| **Security and operations** | [Security](<docs/10_Operations/SECURITY.md>), [environment variables](<docs/10_Operations/ENVIRONMENT_VARIABLES.md>), [backup and recovery](<docs/10_Operations/BACKUP_RECOVERY.md>), [commerce email runbook](<docs/10_Operations/COMMERCE_EMAIL_RUNBOOK.md>), [product media runbook](<docs/10_Operations/PRODUCT_MEDIA_RUNBOOK.md>) |
| **Development workflow** | [Contributing](<docs/11_Workflow/CONTRIBUTING.md>), [branching](<docs/11_Workflow/BRANCHING.md>), [development runtime](<docs/11_Workflow/DEVELOPMENT_RUNTIME.md>), [release process](<docs/11_Workflow/RELEASE_PROCESS.md>), [architecture decisions](<docs/ADR/>) |

The roadmap and phase reports track work over time. Feature descriptions above summarize the current routes and service implementations on the develop branch.

## Contributing

Contributions should follow the existing architecture, branch model, security rules, and service-specific test requirements. Start with [CONTRIBUTING.md](<docs/11_Workflow/CONTRIBUTING.md>) and the relevant feature or architecture guide. Keep credentials, production data, model artifacts, and private environment files out of commits.

## License

ElectroHub is released under the [MIT License](LICENSE).
