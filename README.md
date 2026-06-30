# NerveField API - Express.js, TypeScript, TypeORM, and PostgreSQL (TDD Setup)

This is a boilerplate configuration for an Express.js API built with TypeScript, TypeORM, and PostgreSQL, designed to support Test-Driven Development (TDD) out-of-the-box. The local database environment is configured to run using **Podman** (or Docker).

---

## Technical Stack
- **Runtime & Language**: Node.js & TypeScript
- **Framework**: Express.js
- **ORM**: TypeORM
- **Database**: PostgreSQL (v16)
- **Testing (TDD)**: Jest & Supertest
- **Containerization**: Podman Compose / Docker Compose

---

## Directory Structure
```text
NerveField/
├── src/
│   ├── __tests__/          # Integration and unit tests
│   │   ├── app.test.ts     # General application tests
│   │   └── user.test.ts    # Database-connected CRUD tests
│   ├── config/
│   │   └── db.ts           # TypeORM DataSource setup
│   ├── entity/
│   │   └── User.ts         # Sample database entity
│   ├── app.ts              # Express configuration & routes
│   └── index.ts            # App entry point (connects DB & starts listener)
├── tsconfig.json           # TypeScript configuration
├── jest.config.ts          # Jest configuration
├── docker-compose.yml      # Podman/Docker Compose configuration
├── .env                    # Environment variables (created from .env.example)
└── README.md               # Setup and development instructions
```

---

## Getting Started

### 1. Prerequisites
Make sure you have the following installed on your system:
- **Node.js** (v18+ recommended)
- **Podman** & **Podman Compose** (Or Docker & Docker Compose)

### 2. Install Dependencies
Run the following command to install the required packages:
```bash
npm install
```

### 3. Start the Local PostgreSQL Database with Podman
You can start the database in the background using Podman Compose:
```bash
podman-compose up -d
```
> **Note**: If you are using Docker Compose instead, run `docker-compose up -d`.

This will spin up a PostgreSQL instance with the default configurations specified in `docker-compose.yml`:
- **Database**: `nervedb`
- **Username**: `nerveuser`
- **Password**: `nervepassword`
- **Port**: `5432`

It will also spin up a **pgAdmin** instance to manage the database from your browser:
- **URL**: `http://localhost:5050`
- **Email**: `admin@nervefield.com`
- **Password**: `adminpassword123`

To connect pgAdmin to the database container:
1. Open `http://localhost:5050` and log in.
2. Add a new server:
   - **General Tab**:
     - **Name**: `NerveField DB`
   - **Connection Tab**:
     - **Host name/address**: `postgres` (this matches the database service name in docker-compose)
     - **Port**: `5432`
     - **Maintenance database**: `nervedb`
     - **Username**: `nerveuser`
     - **Password**: `nervepassword` (check "Save password" to keep it logged in)

---

## Running Tests (TDD Workflow)

This setup uses Jest for TDD. To run tests:

### Run Tests Once
Runs all test suites (including health checks and database CRUD) and exits:
```bash
npm run test
```

### Run Tests in Watch Mode (Recommended for TDD)
Automatically watches for file changes and re-runs the corresponding tests:
```bash
npm run test:watch
```

---

## Starting the Application

Once the database is running and tests pass, start the development server:

```bash
npm run dev
```

This starts the application in watch mode using `nodemon` and `ts-node`. The API will be available at:
`http://localhost:3000`

---

## Verifying the API (Endpoints)

You can verify the endpoints using `curl` or any API client:

### 1. Health Check
```bash
curl http://localhost:3000/health
```
**Response:**
```json
{ "status": "ok" }
```

### 2. Create a User (POST)
```bash
curl -X POST http://localhost:3000/users \
  -H "Content-Type: application/json" \
  -d '{"name": "Alice Smith", "email": "alice@example.com"}'
```

### 3. List All Users (GET)
```bash
curl http://localhost:3000/users
```

### 4. Get a User by ID (GET)
```bash
curl http://localhost:3000/users/1
```

### 5. Delete a User (DELETE)
```bash
curl -X DELETE http://localhost:3000/users/1
```
