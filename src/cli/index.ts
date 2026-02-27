#!/usr/bin/env ts-node
/**
 * CLI entrypoint.
 *
 * Usage:
 *   npm run dev -- --carrier ups
 *
 * This file wires everything together — it is the composition root.
 * All dependencies are created here; no dependency is created inside a class.
 *
 * If you add FedEx later:
 *   1. Add `--carrier fedex` branch below.
 *   2. Create FedExCarrier implementing Carrier.
 *   3. Wire it here.  Nothing else changes.
 */

import { config } from '../config/env';
import { AxiosHttpClient } from '../http/http-client';
import { UPSAuth } from '../carriers/ups/ups.auth';
import { UPSClient } from '../carriers/ups/ups.client';
import { UPSMapper } from '../carriers/ups/ups.mapper';
import { UPSCarrier } from '../carriers/ups/ups.carrier';
import { RateService } from '../services/rate.service';
import type { RateRequest } from '../domain/rate';
import { DomainError } from '../domain/errors';

// ---------------------------------------------------------------------------
// Parse --carrier argument
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const carrierFlag = args.find((a) => a.startsWith('--carrier='))?.split('=')[1]
  ?? args[args.indexOf('--carrier') + 1];

if (!carrierFlag) {
  console.error('Usage: npm run dev -- --carrier <ups>');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Sample RateRequest — represents a real-world domestic US shipment
// ---------------------------------------------------------------------------

const sampleRequest: RateRequest = {
  shipper: {
    name: 'Acme Corp',
    addressLines: ['1 Main St'],
    city: 'Atlanta',
    stateProvinceCode: 'GA',
    postalCode: '30301',
    countryCode: 'US',
  },
  shipFrom: {
    name: 'Acme Warehouse',
    addressLines: ['1 Main St'],
    city: 'Atlanta',
    stateProvinceCode: 'GA',
    postalCode: '30301',
    countryCode: 'US',
  },
  shipTo: {
    name: 'Customer',
    addressLines: ['200 Broadway'],
    city: 'New York',
    stateProvinceCode: 'NY',
    postalCode: '10038',
    countryCode: 'US',
  },
  packages: [
    {
      weight: { value: 5, unit: 'LBS' },
      dimensions: { length: 12, width: 10, height: 8, unit: 'IN' },
    },
  ],
  customerContext: 'CLI test run',
};

// ---------------------------------------------------------------------------
// Carrier factory — extend this when adding new carriers
// ---------------------------------------------------------------------------

function buildCarrier(carrierId: string) {
  switch (carrierId.toLowerCase()) {
    case 'ups': {
      const httpClient = new AxiosHttpClient();
      const auth = new UPSAuth(
        {
          clientId: config.ups.clientId,
          clientSecret: config.ups.clientSecret,
          baseUrl: config.ups.baseUrl,
        },
        httpClient,
      );
      const client = new UPSClient({ baseUrl: config.ups.baseUrl }, httpClient);
      const mapper = new UPSMapper();
      return new UPSCarrier(auth, client, mapper);
    }

    default:
      console.error(`Unknown carrier: "${carrierId}". Supported: ups`);
      process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log(`\nCarrier Integration Service`);
  console.log(`Carrier: ${carrierFlag.toUpperCase()}`);
  console.log('─'.repeat(50));

  const carrier = buildCarrier(carrierFlag);
  const service = new RateService(carrier);

  console.log('\nFetching rates for sample shipment...\n');

  const quotes = await service.getRates(sampleRequest);

  if (quotes.length === 0) {
    console.log('No rates returned by carrier.');
    return;
  }

  console.log(`Found ${quotes.length} rate quote(s):\n`);

  for (const quote of quotes) {
    const transit =
      quote.estimatedBusinessDays != null
        ? `${quote.estimatedBusinessDays} business day(s)`
        : 'N/A';

    console.log(`  [${quote.serviceCode}] ${quote.serviceName}`);
    console.log(
      `    Total:    ${quote.totalCharge.currency} ${quote.totalCharge.amount.toFixed(2)}`,
    );
    console.log(
      `    Base:     ${quote.transportationCharge.currency} ${quote.transportationCharge.amount.toFixed(2)}`,
    );
    console.log(`    Transit:  ${transit}`);
    if (quote.billingWeight) {
      console.log(
        `    Billing:  ${quote.billingWeight.value} ${quote.billingWeight.unit}`,
      );
    }
    console.log();
  }
}

main().catch((err) => {
  if (err instanceof DomainError) {
    console.error(`\n[${err.code}] ${err.message}`);
  } else {
    console.error('\nUnexpected error:', err);
  }
  process.exit(1);
});
