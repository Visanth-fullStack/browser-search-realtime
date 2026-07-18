## Design a game leaderboard for displaying the ranking of the players in a competitive event such as an online multiplayer game.

The components in the system expose the Application Programming Interface (**API**) endpoints through Representational State Transfer ([REST](https://en.wikipedia.org/wiki/Representational_state_transfer)) or Remote Procedure Call ([RPC](https://en.wikipedia.org/wiki/Remote_procedure_call)). The best practice to expose public APIs is through REST because of the loose coupling and the easiness to debug. Once the services harden and performance should be tuned further, switch to RPC for internal communications between services. The tradeoffs of RPC are tight coupling and difficulty in debugging [^5], [^6].

The description of HTTP **Request headers** is the following:

| Header | Description |
| --- | --- |
| authorization | authorize your user account |
| content-encoding | compression type used by the data payload |
| method | HTTP Verb |
| content-type | type of data format (JSON or XML) |
| user-agent | use to identify the client for analytics |

The description of HTTP **Response headers** is the following:

| Header | Description |
| --- | --- |
| status code | shows if the request was successful |
| cache-control | set cache |
| content-encoding | compression type used by the payload |
| content-type | type of data format |

---

---

### How to update the score of a player?

The client executes a Hypertext Transfer Protocol ([HTTP](https://en.wikipedia.org/wiki/HTTP)) POST request to update the score of a player. The POST requests are not idempotent.

| ``` 1  2  3  4  5  6  7  8  9 10 11 ``` | ```js /players/:player-id/scores method: POST authorization: Bearer <JWT> content-length: 100 content-type: application/JSON content-encoding: gzip {     player_id: <int>,     score: <int>,     location: Geohash } ``` |
| --- | --- |

The server responds with status code *200 OK* on success.

| ``` 1 ``` | ```js status code: 200 OK ``` |
| --- | --- |

The server responds with status code *202 accepted* for asynchronous processing of score updates.

| ``` 1 ``` | ```js status code: 202 accepted ``` |
| --- | --- |

The server responds with status code *400 bad request* to indicate a failed request due to an invalid request payload by the client.

| ``` 1 ``` | ```js status code: 400 bad request ``` |
| --- | --- |

The client sees a status code *403 forbidden* if the client has valid credentials but not sufficient privileges to act on the resource.

| ``` 1 ``` | ```js status code: 403 forbidden ``` |
| --- | --- |

---

---

### How to view a specific player’s rank and score?

The client executes an HTTP GET request to view a specific player’s rank and score. There is no request body for an HTTP GET request.

| ``` 1 2 3 4 5 ``` | ```js /players/:player-id method: GET authorization: Bearer <JWT> user-agent: Chrome accept: application/json, text/html ``` |
| --- | --- |

The server responds with status code *200 OK* on success.

| ``` 1  2  3  4  5  6  7  8  9 10 11 12 ``` | ```js status code: 200 OK cache-control: private, no-cache, must-revalidate, max-age=5 content-encoding: gzip content-type: application/json  {     player_id: "45231",     player_name: "Rick",     score: 1562,     rank: 1,     updated_at: "2030-10-10T12:11:42Z" } ``` |
| --- | --- |

---

---

### How to view the top 10 players on the leaderboard?

The client executes an HTTP GET request to view the top 10 players on the leaderboard.

| ``` 1 2 3 4 5 ``` | ```js /leaderboard/top/:count method: GET authorization: Bearer <JWT> user-agent: Chrome accept: application/json, text/html ``` |
| --- | --- |

The server responds with status code *200 OK* on success.

| ``` 1  2  3  4  5  6  7  8  9 10 11 12 13 14 15 16 17 18 ``` | ```js status code: 200 OK cache-control: public, no-cache, must-revalidate, max-age=5 content-encoding: gzip content-type: application/json  {   total: 10, (count)   updated_at: "2030-10-10T12:11:42Z",   data: [     {       player_id: "45231",       player_name: "Rick",       score: 1562,       rank: 1,     },     {...}   ] } ``` |
| --- | --- |

---

---

### How to identify the surrounding ranked players?

The client executes an HTTP GET request to view the surrounding ranked players of a player.

| ``` 1 2 3 4 5 ``` | ```js /leaderboard/:player-id/:count method: GET authorization: Bearer <JWT> user-agent: Chrome accept: application/json, text/html ``` |
| --- | --- |

The server responds with status code *200 OK* on success.

| ``` 1  2  3  4  5  6  7  8  9 10 11 12 13 14 15 16 17 18 ``` | ```js status code: 200 OK cache-control: private, no-cache, must-revalidate, max-age=5 content-encoding: gzip content-type: application/json  {   total: 6, (count)   updated_at: "2030-10-10T12:11:42Z",   data: [     {       player_id: "45231",       player_name: "Morty",       score: 1562,       rank: 2,     },     {...}   ] } ``` |
| --- | --- |

---

---

### How to view the health of a service?

The client executes an HTTP HEAD request to view the health of a service.

| ``` 1 2 ``` | ```js /:service/health method: HEAD ``` |
| --- | --- |

The server responds with status code *200 OK* on success.

| ``` 1 ``` | ```js status code: 200 OK ``` |
| --- | --- |

The server responds with status code *500 Internal Error* to signal a server failure.

| ``` 1 ``` | ```js status code: 500 Internal Error ``` |
| --- | --- |

## Give a short Introduction about yourself.

"Hi, I’m Visanth Kallazhi. I am a Full Stack and Forward Deployed Engineer with five years of experience specializing in building, hardening, and scaling production-grade systems, with a heavy focus on Agentic AI architecture and cloud-native infrastructure.

Throughout my career, I’ve specialized in taking rapid prototypes—or 'vibe coding' concepts—and turning them into resilient, enterprise-ready applications. Currently, at Lyve Global Technology, I work as a Forward Deployed Engineer where I bridge the gap between complex AI capabilities and real-world operational impact. For instance, I recently architected and deployed an autonomous multi-agent platform using LangGraph and the Claude API that handles logistics end-to-end, which successfully eliminated 38% of our tier-1 support ticket volume and saved over $120K annually.

My technical foundation spans the entire lifecycle of modern engineering. On the AI and data side, I build advanced RAG pipelines evaluated with frameworks like RAGAS and manage LLMOps to control inference costs. On the full-stack and DevOps side, I have a strong track record of re-platforming legacy monoliths into Next.js and FastAPI microservices, and setting up robust GitOps pipelines using GitHub Actions, ArgoCD, and Kubernetes to achieve zero-downtime deployments.

Ultimately, I view myself as an Agentic Systems Builder. I love sitting at the intersection of cutting-edge AI orchestration and rugged cloud infrastructure, engineering autonomous workflows that drive measurable business outcomes. That’s exactly what draws me to this role, and I’m excited to discuss how I can bring that execution-focused mindset to your team."

## Explain a complex situation you have encountered and how did you resolved it. Give a real production issue, what was the problem, how it encountered, how it us debugged, hw it is solved, any achievement result. Use a react nodejs mongodb aws project.

An excellent example of a complex production issue I encountered involved a real-time order-tracking and dispatch coordination platform built with a **React** frontend, a **Node.js/Express** backend, a **MongoDB** database, and hosted on **AWS**.

Here is the breakdown of how the issue manifested, how we diagnosed it, the architectural fix, and the resulting performance gains.

---

### 1. The Problem: The Cascading Connection Collapse

During a peak demand window (a major promotional event), the platform experienced severe degradation.

* **Symptoms:** The Node.js API servers spiked to **100% CPU utilization**, API gateway timeouts ($504$ Gateway Timeout) started cascading, and frontend users were met with frozen tracking screens and broken maps.
* **Business Impact:** Drivers could not receive dispatch updates, and customers were left unable to track their deliveries in real-time, risking critical SLAs.

---

### 2. How It Was Encountered (The Root Cause)

The system had been designed with a **polling architecture** on the frontend. Every React client tracking an active delivery sent an HTTP GET request to the Node.js backend every 3 seconds to fetch the latest MongoDB coordinates of the driver.

When concurrent user traffic scaled rapidly:

1. **Database Bottleneck:** MongoDB was hit with tens of thousands of read queries per second for the exact same active delivery documents.
2. **Event Loop Starvation:** Node.js, being single-threaded, spent all its CPU cycles handling the massive overhead of parsing HTTP headers, opening/closing TCP connections, and serialization/deserialization for thousands of repetitive requests.
3. **Cascading Failure:** The AWS Application Load Balancer (ALB) marked the overwhelmed EC2 instances as unhealthy and took them out of rotation, forcing the remaining instances to absorb the traffic and instantly crash.

---

### 3. How It Was Debugged

To isolate the failure vector under intense pressure, I took a systematic approach:

* **Infrastructure Metrics (AWS CloudWatch):** CloudWatch metrics revealed that memory usage was stable, but **CPU utilization hit a hard ceiling at 100%** on the ECS container tasks, pointing directly to CPU-bound processing or an unoptimized event loop.
* **Database Profiling (MongoDB Atlas Profiler):** The profiler highlighted massive numbers of `COLLSCAN` (collection scans) and high execution times on the location-tracking collection. The sheer volume of incoming reads was exhausting the connection pool.
* **APM Tracing (AWS X-Ray / Datadog):** Distributed tracing showed that frontend requests spent 80% of their time waiting in the Node.js event loop queue before even executing database logic. This confirmed **Event Loop Starvation** caused by high-frequency HTTP polling.

---

### 4. How It Was Resolved

A temporary band-aid was applied by increasing the polling interval on the frontend to 15 seconds and scaling out the AWS ECS tasks. However, the long-term, production-grade fix required an architectural overhaul moving from a pull-based model to an **event-driven, push-based architecture**.

```
[React Client] <---> [AWS ALB] <---> [Node.js (WebSockets)] <---> [Redis Pub/Sub] <---> [Driver App Updates]
                                                                        ^
                                                                        | (Async Write)
                                                                 [MongoDB Atlas]

```

### Step 1: Implementing WebSockets

I replaced the legacy HTTP polling system with a real-time **WebSocket connection** network using `socket.io`. Instead of a client constantly asking for updates, the client established a single, persistent, long-lived TCP connection.

### Step 2: Introducing Redis Pub/Sub for Horizontal Scaling

Because a single Node.js server can only handle a finite number of open sockets, we needed to scale horizontally across multiple AWS ECS tasks. I integrated **Redis Architecture** as a Pub/Sub message broker backend.

* When a driver's phone updated their GPS coordinates, the backend published the event to a Redis channel (e.g., `order:order_id:location`).
* Whichever Node.js server was hosting that specific customer's WebSocket connection subscribed to that Redis channel and instantly pushed the coordinates down to the React frontend.

### Step 3: Offloading MongoDB Reads

Instead of every single customer read hitting MongoDB, coordinate updates were streamed directly through Redis memory to the client. The backend performed an asynchronous, batched write to MongoDB every 10 seconds solely for auditing and historical telemetry, completely shielding the database from real-time read pressure.

---

### 5. Achievement & Results

By moving to an event-driven, full-stack workflow, we achieved massive technical and operational milestones:

* **Resource Optimization:** Cut overall server load by **65%** and eliminated the CPU spikes entirely.
* **Scalability:** The platform seamlessly maintained over **8,000 concurrent WebSocket connections** without a single timeout or degraded state.
* **Cost Reduction:** Because the infrastructure no longer needed to scale aggressively to handle dead weight polling traffic, we significantly reduced cloud compute costs.
* **User Experience:** Latency for location updates dropped from a choppy 3-to-15 second delay to true, near-instantaneous fluid tracking, protecting our operational delivery SLAs.

