# Resource limits and security

The portable profile permits 16 sources, 32 edges, dependency depth 8, 32,768 points, 65,536 field nodes, 65,536 evaluations and 1,048,576 weighted work units. One expression permits 2,048 characters, 512 tokens, 256 nodes and depth 32. The ABI checks input size and reports structured errors. No filesystem, host functions, network, code generation or arbitrary loops are available to FPEL.

Local sessions permit up to 1,000,000 points or 1,048,576 field samples within aggregate limits and a work budget of 128,000,000. The separate mesh limit is 1,000,000 nodes, 300,000 segments and 64 levels. The portable and local TypeScript memory estimates are 32 and 256 MiB. Cooperative time limits are 500 and 15,000 ms. Native sessions use counters and cancellation. These are admission checks and estimates, not process isolation. A trusted host callback cannot be forcibly interrupted by a cooperative timer. Use portable inputs for untrusted data.
