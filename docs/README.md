# Project documentation

See the [setup guide](../README.md) for the current architecture, Docker
instructions, device registration, and a two-device file transfer walkthrough.

The Spring Boot backend authenticates devices, tracks online status, and issues
transfer grants. Each local React UI controls a C++ agent. The agents stream
files and folders directly between devices.

## Historical proposal and planning documents

These documents preserve the original scope, mockups, and milestones.
Their checklists and future-work descriptions reflect the planning stage.

- [Project overview and scope](project-overview.md): goals, team, required user capabilities, and exclusions.
- [Architecture and API planning](architecture.md): component responsibilities, proposed tools, recorded decisions, and unresolved contracts.
- [UI design and interaction decisions](ui-design.md): six approved blue-theme mockups, page behavior, file browsing/sharing, and transfer queue decisions.
- [Implementation plan](implementation-plan.md): ordered tasks, deadlines, and deliverables.
- [Evaluation plan](evaluation-plan.md): experiments, measurements, and required evidence.
- [Original PDF](sources/file-transfer-across-network.pdf): authoritative source for this conversion.
