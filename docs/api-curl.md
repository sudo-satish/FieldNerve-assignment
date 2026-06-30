# API Testing Guide — cURL / Postman

## Prerequisites

```bash
# Start infrastructure
docker compose up -d postgres redis

# Start API server
npm run dev

# Seed sample data (10 vendors + 4 work requirements)
npm run seed
```

---

## 1. Health Check

```bash
curl http://localhost:3000/health
```

---

## 2. Auth

### Register
```bash
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name": "Test User", "email": "test@example.com", "password": "password123"}'
```

### Login
```bash
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "test@example.com", "password": "password123"}'
```
Save `accessToken` and `refreshToken` from the response.

### Get Current User
```bash
curl http://localhost:3000/auth/me \
  -H "Authorization: Bearer <ACCESS_TOKEN>"
```

### Refresh Token
```bash
curl -X POST http://localhost:3000/auth/refresh \
  -H "Content-Type: application/json" \
  -d '{"refreshToken": "<REFRESH_TOKEN>"}'
```

### Logout
```bash
curl -X POST http://localhost:3000/auth/logout \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"refreshToken": "<REFRESH_TOKEN>"}'
```

---

## 3. Vendors

### List All Vendors
```bash
curl http://localhost:3000/vendors
```

### Create Vendor
```bash
curl -X POST http://localhost:3000/vendors \
  -H "Content-Type: application/json" \
  -d '{
    "name": "NovaTech Solutions",
    "vendorType": "Contractor",
    "category": "IT",
    "contactName": "Alice Wang",
    "contactEmail": "alice@novatech.com",
    "contactPhone": "+14155551234",
    "operatingLocation": "San Francisco, USA",
    "rating": 4.8,
    "rate": 42000,
    "currentStatus": "ACTIVE",
    "description": "Cloud infrastructure and DevOps consulting",
    "website": "https://novatech.example.com"
}'
```

### Get Vendor by ID
```bash
curl http://localhost:3000/vendors/1
```

### Update Vendor
```bash
curl -X PATCH http://localhost:3000/vendors/1 \
  -H "Content-Type: application/json" \
  -d '{"rating": 5.0, "rate": 45000}'
```

### Delete Vendor
```bash
curl -X DELETE http://localhost:3000/vendors/1
```

---

## 4. Vendor Documents

### List Documents for a Vendor
```bash
curl http://localhost:3000/vendors/1/documents
```

### Create Document
```bash
curl -X POST http://localhost:3000/vendors/1/documents \
  -H "Content-Type: application/json" \
  -d '{
    "documentType": "Business License",
    "documentNumber": "BL-2027-4412",
    "status": "VERIFIED",
    "expiryDate": "2028-12-31T00:00:00.000Z",
    "fileName": "business_license.pdf",
    "fileUrl": "https://storage.example.com/vendors/1/license.pdf"
}'
```

### Get Document by ID
```bash
curl http://localhost:3000/vendors/1/documents/1
```

### Update Document
```bash
curl -X PATCH http://localhost:3000/vendors/1/documents/1 \
  -H "Content-Type: application/json" \
  -d '{"status": "EXPIRED"}'
```

### Delete Document
```bash
curl -X DELETE http://localhost:3000/vendors/1/documents/1
```

---

## 5. Work Requirements

### List All
```bash
curl http://localhost:3000/work-requirements
```

### Create
```bash
curl -X POST http://localhost:3000/work-requirements \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Data Center Migration",
    "category": "IT",
    "location": "San Francisco, USA",
    "estimatedValue": 55000,
    "priority": "HIGH",
    "expectedStartDate": "2027-09-01T00:00:00.000Z"
}'
```

### Get by ID
```bash
curl http://localhost:3000/work-requirements/1
```

### Update
```bash
curl -X PATCH http://localhost:3000/work-requirements/1 \
  -H "Content-Type: application/json" \
  -d '{"estimatedValue": 60000, "priority": "CRITICAL"}'
```

### Delete
```bash
curl -X DELETE http://localhost:3000/work-requirements/1
```

---

## 6. Async Recommendations (Core Feature)

### Step 1: Trigger Recommendation Job
```bash
curl -X POST http://localhost:3000/work-requirements/1/recommendations
```
**Response:** `202 Accepted`
```json
{
  "message": "Vendor recommendation job enqueued",
  "job": {
    "id": "uuid-here",
    "workRequirementId": 1,
    "status": "PENDING",
    "attempts": 0
  }
}
```

### Step 2: Poll for Results
```bash
curl http://localhost:3000/work-requirements/1/recommendations
```
**Response while processing:**
```json
{ "status": "PROCESSING", "results": [] }
```

**Response when scored (awaiting AI summary):**
```json
{ "status": "SUMMARIZING", "results": [...] }
```

**Response when complete:**
```json
{
  "status": "COMPLETED",
  "results": [
    {
      "score": 87.5,
      "vendor": { "id": 2, "name": "Byte Builders", ... },
      "breakdown": {
        "ratingScore": 84.0,
        "locationScore": 100.0,
        "documentScore": 50.0,
        "budgetScore": 100.0,
        "explanation": "..."
      }
    }
  ]
}
```

> Make sure the **Recommendation Worker** is running to process the job:
> ```bash
> npm run worker:dev
> ```

---

## 7. Users

```bash
# List
curl http://localhost:3000/users

# Create
curl -X POST http://localhost:3000/users \
  -H "Content-Type: application/json" \
  -d '{"name": "Alice Smith", "email": "alice@example.com"}'

# Get by ID
curl http://localhost:3000/users/1

# Delete
curl -X DELETE http://localhost:3000/users/1
```

---

## Postman Import

1. Open Postman → **Import** → **Raw Text**
2. Paste any of the curl commands above
3. Postman auto-parses method, URL, headers, and body
4. Save as requests in a collection

For the async recommendation flow, create a collection with two requests:
- **Trigger**: `POST /work-requirements/:id/recommendations`
- **Poll**: `GET /work-requirements/:id/recommendations`

Run the seed data first (`npm run seed`) so vendors and work requirements exist before testing.
