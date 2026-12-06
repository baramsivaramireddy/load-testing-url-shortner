
# URL Shortener - Phase 1 Specification

## Overview

The URL shortener converts a long URL into a short, unique code and redirects users who request that code to the original URL.

The system must support at least 5 billion URLs, with 10 billion URLs as a target capacity.

## Functional Requirements

1. Create a short code for a valid long URL.
2. Redirect a short URL to its corresponding long URL.
3. Allow the same long URL to create a different short code 

## Non-Functional Requirements

| Requirement | Target |
| --- | --- |
| Short URL creation latency | 500 ms or less |
| Redirect lookup latency | 100 ms or less |
| Read workload | 95% |
| Write workload | 5% |
| Supported URL count | 5-10 billion |

## User Stories

- **US-1:** As a user, I want to create a short code from a long URL so that I can share a compact link.
- **US-2:** As a user, I want to retrieve the original long URL from a short code so that I can reach the intended destination.
- **US-3:** As the system, I want to generate enough unique codes to support 5-10 billion URLs.
- **US-4:** As a user, I want a not-found response when the requested code does not exist.

## Domain Model

### Link

| Field | Description |
| --- | --- |
| `long_url` | The original URL |
| `code` | The unique short code |
| `created_at` | Timestamp when the link was created |

### CodeGeneratorService

- `generate_code()` - Generate a candidate short code.
- `encode(number)` - Encode a generated number using Base62.
- `generate_random_number()` - Generate a cryptographically secure random number.

### LinkService

- `create_link(long_url)` - Validate the URL, generate a unique code, and persist the link.
- `get_long_url(code)` - Find the original URL for a short code.

### RepositoryService

- `save_link(link)` - Persist a new link.
- `find_link(code)` - Retrieve a link by its short code.

## Data Model

### Link Table

| Column | Type | Constraints |
| --- | --- | --- |
| `id` | BIGINT | Primary key |
| `long_url` | VARCHAR | Not null |
| `code` | VARCHAR | Unique, not null |
| `created_at` | TIMESTAMP | Not null |

An index should be created on `code` to optimize redirect lookups.

## API Design

### Create a Short URL

**Request**

```http
POST /api/links
Content-Type: application/json

{
  "long_url": "https://example.com"
}
```

**Success response**

```http
201 Created
Content-Type: application/json

{
  "code": "kjlk",
  "short_url": "https://short.example/kjlk"
}
```

**Error responses**

- `400 Bad Request` - The URL is missing or invalid.
- `409 Conflict` - No unique code could be generated after retries.
- `500 Internal Server Error` - An unexpected server error occurred.

### Redirect to a Long URL

**Request**

```http
GET /api/links/{code}
```

**Success response**

```http
302 Found
Location: https://example.com
```

**Error response**

- `404 Not Found` - The code does not exist.


## Code Generation Strategy

Use Base62, which contains 62 characters: `A-Z`, `a-z`, and `0-9`.

With a 7-character code, the system can generate up to `62^7`, or approximately 3.52 trillion unique codes. This provides enough headroom for 5-10 billion URLs and reduces collision probability compared with a 6-character code.

For collision prevention:

1. Generate a cryptographically secure random candidate code.
2. Try to save the link with that code.
3. If a unique constraint collision occurs, retry with a new code up to three times.
4. Return `409 Conflict` if all retries fail.

## UI

Wireframe:

https://excalidraw.com/#json=fYUiPqeMssGlPlpLG5qUD,w8LhQ_cTjtstuhGVf3dH_w

## Create Link Sequence

1. The client sends `POST /api/links` with a long URL.
2. `LinkController` validates the request and calls `LinkService.create_link()`.
3. `LinkService` calls `CodeGeneratorService.generate_code()`.
4. `CodeGeneratorService` creates a cryptographically secure random number, encodes it using Base62, and returns a code.
5. `LinkService` calls `RepositoryService.save_link()`.
6. If saving fails due to a code collision, `LinkService` generates and retries up to three times.
7. On success, `LinkController` returns `201 Created` with the short code and URL.
8. On failure, `LinkController` returns an appropriate error status.

## Get Long URL Sequence

1. The client sends `GET /api/links/{code}`.
2. `LinkController` calls `LinkService.get_long_url(code)`.
3. `LinkService` calls `RepositoryService.find_link(code)`.
4. If the link is found, the controller returns `302 Found` and sets `Location` to the long URL.
5. If the link is not found, the controller returns `404 Not Found`.