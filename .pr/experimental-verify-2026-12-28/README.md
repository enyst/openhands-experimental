# Experimental Verify nightly, December 28, 2026

- Canvas main `627c2b107d1512bdd0de3e37ef0ee68bfe0e69c36bfedf5bec9800c64befc41e`
- Server and SDK main `cca8bf29627a6dc963632fb784fc8ce1de2826031e0b0795bccaf547b07305fe`
- Canvas maintenance baseline `624d172a72c0ea89f37a25c4b7496d92e1c02a813a43c36b7cd6102948f97903`, December 8

Canvas main advanced during review to update its Server pin. The checks below were repeated on that exact Canvas main and the new Server pin, which contains only the verifier changes from [Server #86](https://github.com/enyst/openhands-agent-server/pull/86).

The ordinary Local member front booted from the paired checkouts. Chromium loaded build `218d78f63b65a264` at 1440 × 1000 and 390 × 844. Agent Server 1.67.0 met the Canvas minimum of 1.64.0. The launcher's editable Python installation resolves to the pinned Server checkout. The handler returned 401 before sign-in and 200 for authenticated settings.

Drive F25.add-backend-policy from `/conversations` through the selector and **Manage Backends**, then repeat using the disposable run's startup feature policy. Both Add controls were present at each size under the default policy and absent when disabled. The connected Local selection, Manage Backends entry, and Local edit entry appeared in all four cases.

- Desktop [default selector](default-desktop-selector.png), [default Manage](default-desktop-manage.png), [disabled selector](disabled-desktop-selector.png), [disabled Manage](disabled-desktop-manage.png)
- Phone [default selector](default-phone-selector.png), [default Manage](default-phone-manage.png), [disabled selector](disabled-phone-selector.png), [disabled Manage](disabled-phone-manage.png)
- [Loaded build, policy counts and compatibility checks](backend-policy.json)

The map structure, route coverage, strict test-ID audit, isolation tests and 95 Verify CLI tests passed. This is a partial maintenance pass. Provider-backed entry points, the automation service on this launcher, and protected credential fixtures requiring isolated networking have coverage gaps. The December 8 baseline stays in place. The paired Server verifier PR #86 is merged.
