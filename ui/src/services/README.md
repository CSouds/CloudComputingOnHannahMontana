# Device and transfer services

`devices.ts` reads enrolled devices and presence from Spring Boot. `lan.ts`
talks to the loopback agent API for local share management and peer browsing.
`transfers.ts` polls the controller's durable queue and exposes the same state
to Home and Transfers. The destination agent reports actual bytes received and
the final filename.

The browser sends commands to the local agent, which obtains limited-use LAN
grants from Spring Boot. The destination downloads the file from the source
agent. See the project README for LAN setup.
