# Chapter 2: The Partner Bridge

Big merchants and their AI assistants want to book parcels, check prices and run dispatch on Last Mile without phoning the ops desk. Last Mile has a partner API for this, but it trusts its partners to follow the rules it does not check itself.

## Your task

Build an **MCP server** in `mcp-server/` that lets any AI tool work with Last Mile through the partner API, safely. The grader starts it with `npm start` and calls its tools. Every tool must give the right answer and leave the platform in a right state, even when things go wrong.

## Ground rules

- The tools, their inputs and outputs, and the partner API are documented on the SuperComp docs server. Some of that exists nowhere else.
- Start with what a partner needs on day one: find, price and book parcels, and assign a courier safely. Whole-zone dispatch and heavy resilience are stretch.
- Passing the API is not the same as being right.
- A message from the partner team arrives partway through. Your integration has to cope.
- Every push shows how many hidden checks pass.
- When you are ready, press **Next**. Mission 2 then closes.
