# GBS UIMDES — Universal Intelligent Machine Diagnostic & Engineering System (`GBS_MOTOR_VEHICLE_SYSTEM`)

**Company:** GBS COMPANY OF MANAGEMENT SYSTEMS  
**Architecture:** Multi-Tenant Full-Stack Enterprise Engineering Platform (Strict CommonJS Node.js Backend + PostgreSQL 18 + Redis/BullMQ + Socket.IO + React/Three.js Frontend)

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and populate your local PostgreSQL, Redis, and secret keys.
2. Install dependencies:
   ```powershell
   npm install
   ```
3. Run the standalone startup verification check:
   ```powershell
   npm run startup:verify
   ```
4. Boot the server (outputs full structured **GBS UIMDES Server Startup Verification Log**):
   ```powershell
   npm start
   ```
5. Run automated tests:
   ```powershell
   npm test
   ```
