/**
 * Stream-friendly reducers for AWS Price List Bulk API CSV rows.
 */

const EC2_COMPUTE_REQUIRED = [
  'TermType',
  'Product Family',
  'Tenancy',
  'Operating System',
  'Pre Installed S/W',
  'CapacityStatus',
  'License Model',
  'Unit',
  'PricePerUnit',
  'Region Code',
  'Instance Type',
];

const STANDARD_REGION_RE = /^[a-z]{2}-[a-z]+-\d+$/;

export function isStandardCommercialRegion(code) {
  if (typeof code !== 'string') return false;
  if (code.startsWith('us-gov-') || code.startsWith('cn-')) return false;
  return STANDARD_REGION_RE.test(code);
}

export function commercialRegions(regionIndex) {
  return Object.values(regionIndex?.regions ?? {}).filter((r) => isStandardCommercialRegion(r?.regionCode));
}

export function assertColumns(headerKeys, required, label) {
  const missing = required.filter((c) => !headerKeys.has(c));
  if (missing.length > 0) {
    throw new Error(`Missing required CSV columns for ${label}: ${missing.join(', ')}`);
  }
}

function price(row) {
  const v = Number.parseFloat(row['PricePerUnit'] ?? '');
  return Number.isFinite(v) ? v : null;
}

function isAwsRegionRow(row) {
  return row['Location Type'] === 'AWS Region';
}

function isTierZero(row) {
  const start = row['StartingRange'];
  return start === '0' || start === 0;
}

function usageType(row) {
  return row['usageType'] ?? '';
}

function normEngine(raw) {
  const e = (raw ?? '').toLowerCase();
  if (e.includes('aurora') && e.includes('postgres')) return 'aurora-postgresql';
  if (e.includes('aurora') && e.includes('mysql')) return 'aurora-mysql';
  if (e === 'postgresql' || e === 'postgres') return 'postgres';
  if (e === 'mysql') return 'mysql';
  if (e === 'mariadb') return 'mariadb';
  return null;
}

function cacheEngine(engine) {
  const e = (engine ?? '').toLowerCase();
  if (e.includes('redis')) return 'redis';
  if (e.includes('memcached')) return 'memcached';
  if (e.includes('valkey')) return 'valkey';
  return null;
}

export function emptyRegion(region) {
  return {
    schemaVersion: 1,
    region,
    publicationDate: '',
    ec2: {},
    ebs: {},
    rds: {},
    rdsStorage: {},
    elasticache: {},
    eksClusterHour: null,
    natGateway: null,
    alb: null,
    nlb: null,
    dynamodb: null,
    lambda: null,
    s3: null,
  };
}

export function reduceEc2Row(row, bucket) {
  if (!isAwsRegionRow(row) || !isTierZero(row)) return;
  const family = row['Product Family'];
  const term = row['TermType'];
  const unit = row['Unit'];
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;

  if (family === 'Compute Instance') {
    if (term !== 'OnDemand' || unit !== 'Hrs') return;
    if (row['Tenancy'] !== 'Shared') return;
    if (row['Operating System'] !== 'Linux') return;
    if ((row['Pre Installed S/W'] ?? 'NA') !== 'NA') return;
    if (row['CapacityStatus'] !== 'Used') return;
    if (row['License Model'] !== 'No License required') return;
    const op = row['operation'] ?? '';
    if (op !== 'RunInstances' && !op.startsWith('RunInstances:')) return;
    if (op !== 'RunInstances') return;
    const it = row['Instance Type'];
    const p = price(row);
    if (!it || p === null) return;
    if (bucket.ec2[it] === undefined || p < bucket.ec2[it]) {
      bucket.ec2[it] = p;
    }
    return;
  }

  if (family === 'Storage' && term === 'OnDemand') {
    const vol = (row['Volume API Name'] ?? row['Volume Type'] ?? '').toLowerCase();
    if (!vol || !['gp2', 'gp3', 'io1', 'io2', 'st1', 'sc1', 'standard'].includes(vol)) return;
    const p = price(row);
    if (p === null) return;
    if (!bucket.ebs[vol]) bucket.ebs[vol] = {};
    const usage = usageType(row);
    if ((unit === 'GB-Mo' || unit === 'GB-month') && usage === `EBS:VolumeUsage.${vol}`) {
      bucket.ebs[vol].gbMonth = p;
    } else if (unit === 'IOPS-Mo' && usage === `EBS:VolumeP-IOPS.${vol}`) {
      bucket.ebs[vol].iopsMonth = p;
    } else if (unit === 'Mbps-Mo' && usage === 'EBS:VolumeP-Throughput.gp3' && vol === 'gp3') {
      bucket.ebs[vol].throughputMbpsMonth = p;
    }
    return;
  }

  if (family === 'NAT Gateway' && term === 'OnDemand') {
    const p = price(row);
    if (p === null) return;
    if (!bucket.natGateway) bucket.natGateway = { hour: null, gb: null };
    const desc = (row['PriceDescription'] ?? '').toLowerCase();
    if (unit === 'Hrs' || desc.includes('hour')) {
      bucket.natGateway.hour = p;
    } else if (unit === 'GB' || desc.includes(' processed')) {
      bucket.natGateway.gb = p;
    }
    return;
  }
}

export function reduceRdsRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || !isAwsRegionRow(row) || !isTierZero(row)) return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const family = row['Product Family'];
  const deployment = (row['Deployment Option'] ?? '').toLowerCase();
  const multi = deployment.includes('multi') ? 'multi' : 'single';

  if (family === 'Database Instance') {
    const engine = normEngine(row['Database Engine']);
    const cls = row['Instance Type'] ?? row['Database Instance Class'];
    const unit = row['Unit'];
    if (!engine || !cls || unit !== 'Hrs') return;
    const p = price(row);
    if (p === null) return;
    const key = `${engine}:${cls}:${multi}`;
    bucket.rds[key] = p;
    return;
  }

  if (family === 'Database Storage') {
    const volType = (row['Volume Type'] ?? '').toLowerCase();
    const media = (row['Storage Media'] ?? '').toLowerCase();
    const storageType = volType.includes('gp3')
      ? 'gp3'
      : volType.includes('gp2')
        ? 'gp2'
        : volType.includes('io1')
          ? 'io1'
          : volType.includes('io2')
            ? 'io2'
            : media.includes('gp3')
              ? 'gp3'
              : media.includes('gp2')
                ? 'gp2'
                : media.includes('io1')
                  ? 'io1'
                  : media.includes('io2')
                    ? 'io2'
                    : 'standard';
    const p = price(row);
    if (p === null || row['Unit'] !== 'GB-Mo') return;
    const key = `${storageType}:${multi}`;
    bucket.rdsStorage[key] = p;
  }
}

export function reduceElastiCacheRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || row['Unit'] !== 'Hrs' || !isAwsRegionRow(row) || !isTierZero(row)) return;
  if (row['Product Family'] !== 'Cache Instance') return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const engine = cacheEngine(row['Cache Engine'] ?? row['Product Family']);
  const node = row['Cache Node Type'] ?? row['Instance Type'];
  const p = price(row);
  if (!engine || !node || p === null) return;
  bucket.elasticache[`${engine}:${node}`] = p;
}

export function reduceEksRow(row, bucket) {
  const unit = row['Unit'];
  if (row['TermType'] !== 'OnDemand' || !['Hrs', 'Hours', 'hours'].includes(unit) || !isAwsRegionRow(row) || !isTierZero(row)) {
    return;
  }
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const usage = usageType(row);
  if (!usage.endsWith('AmazonEKS-Hours:perCluster')) return;
  const p = price(row);
  if (p === null) return;
  if (bucket.eksClusterHour === null || p < bucket.eksClusterHour) {
    bucket.eksClusterHour = p;
  }
}

export function reduceElbRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || !isAwsRegionRow(row) || !isTierZero(row)) return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const family = row['Product Family'] ?? '';
  const p = price(row);
  if (p === null) return;
  const unit = row['Unit'];
  const usage = usageType(row);
  if (family.includes('Load Balancer-Application')) {
    if (!bucket.alb) bucket.alb = { hour: null, lcuHour: null };
    if (unit === 'Hrs' && usage.includes('LoadBalancerUsage')) bucket.alb.hour = p;
    if (unit === 'Hrs' && usage.includes('LCUUsage')) bucket.alb.lcuHour = p;
    return;
  }
  if (family.includes('Load Balancer-Network')) {
    if (!bucket.nlb) bucket.nlb = { hour: null, lcuHour: null };
    if (unit === 'Hrs' && usage.includes('LoadBalancerUsage')) bucket.nlb.hour = p;
    if (unit === 'Hrs' && usage.includes('LCUUsage')) bucket.nlb.lcuHour = p;
  }
}

export function reduceDynamoRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || !isAwsRegionRow(row)) return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const p = price(row);
  if (p === null) return;
  if (!bucket.dynamodb) bucket.dynamodb = { rcuHour: null, wcuHour: null };
  const usage = usageType(row);
  if (row['Unit'] === 'ReadCapacityUnit-Hrs' && usage === 'ReadCapacityUnit-Hrs' && p > 0) {
    const start = Number(row['StartingRange'] ?? 0);
    if (start <= 0) return;
    const curStart = bucket.dynamodb._rcuStart ?? Infinity;
    if (start < curStart) {
      bucket.dynamodb.rcuHour = p;
      bucket.dynamodb._rcuStart = start;
    }
  }
  if (row['Unit'] === 'WriteCapacityUnit-Hrs' && usage === 'WriteCapacityUnit-Hrs' && p > 0) {
    const start = Number(row['StartingRange'] ?? 0);
    if (start <= 0) return;
    const curStart = bucket.dynamodb._wcuStart ?? Infinity;
    if (start < curStart) {
      bucket.dynamodb.wcuHour = p;
      bucket.dynamodb._wcuStart = start;
    }
  }
}

export function reduceLambdaRow(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || !isAwsRegionRow(row) || !isTierZero(row)) return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const p = price(row);
  if (p === null) return;
  if (!bucket.lambda) bucket.lambda = { requestPerMillion: null, gbSecond: null };
  const desc = (row['PriceDescription'] ?? '').toLowerCase();
  if (desc.includes('request') && row['Unit'] === 'Requests') {
    bucket.lambda.requestPerMillion = p * 1_000_000;
  }
  const usage = usageType(row);
  if (
    row['Unit'] === 'Lambda-GB-Second' &&
    usage === 'Lambda-GB-Second' &&
    !usage.includes('ARM') &&
    p > 0
  ) {
    bucket.lambda.gbSecond = p;
  }
}

export function reduceS3Row(row, bucket) {
  if (row['TermType'] !== 'OnDemand' || !isAwsRegionRow(row) || !isTierZero(row)) return;
  const region = row['Region Code'];
  if (region && region !== bucket.region) return;
  const p = price(row);
  if (p === null) return;
  if (!bucket.s3) bucket.s3 = { standardGbMonth: null, putPer1k: null, getPer1k: null };
  const usage = usageType(row);
  const desc = (row['PriceDescription'] ?? '').toLowerCase();
  if (row['Unit'] === 'GB-Mo' && desc.includes('storage')) bucket.s3.standardGbMonth = p;
  if (row['Unit'] === 'Requests' && usage.includes('Requests-Tier1')) bucket.s3.putPer1k = p * 1000;
  if (row['Unit'] === 'Requests' && usage.includes('Requests-Tier2')) bucket.s3.getPer1k = p * 1000;
}

/**
 * Test helper: apply rows from a fixture CSV for a given offer.
 * @param {'ec2'|'rds'|'elasticache'|'eks'|'elb'|'dynamodb'|'lambda'|'s3'} offer
 */
export function reduceRows(offer, rows, region = 'us-east-1') {
  assertColumnsForOffer(offer, new Set(Object.keys(rows[0] ?? {})));
  const bucket = emptyRegion(region);
  for (const row of rows) {
    applyOfferRow(offer, row, bucket);
  }
  return finalizeRegion(bucket);
}

export function assertColumnsForOffer(offer, headerKeys) {
  switch (offer) {
    case 'ec2':
      assertColumns(headerKeys, EC2_COMPUTE_REQUIRED, 'AmazonEC2');
      break;
    case 'rds':
      assertColumns(headerKeys, ['TermType', 'Product Family', 'Region Code', 'PricePerUnit', 'Unit'], 'AmazonRDS');
      break;
    default:
      assertColumns(headerKeys, ['TermType', 'Region Code', 'PricePerUnit'], offer);
  }
}

export function applyOfferRow(offer, row, bucket) {
  switch (offer) {
    case 'ec2':
      reduceEc2Row(row, bucket);
      break;
    case 'rds':
      reduceRdsRow(row, bucket);
      break;
    case 'elasticache':
      reduceElastiCacheRow(row, bucket);
      break;
    case 'eks':
      reduceEksRow(row, bucket);
      break;
    case 'elb':
      reduceElbRow(row, bucket);
      break;
    case 'dynamodb':
      reduceDynamoRow(row, bucket);
      break;
    case 'lambda':
      reduceLambdaRow(row, bucket);
      break;
    case 's3':
      reduceS3Row(row, bucket);
      break;
    default:
      break;
  }
}

export function finalizeRegion(bucket) {
  if (bucket.dynamodb) {
    delete bucket.dynamodb._rcuStart;
    delete bucket.dynamodb._wcuStart;
  }
  if (!bucket.publicationDate) {
    bucket.publicationDate = new Date().toISOString();
  }
  if (bucket.natGateway && bucket.natGateway.hour === null) bucket.natGateway = null;
  if (bucket.alb && bucket.alb.hour === null) bucket.alb = null;
  if (bucket.nlb && bucket.nlb.hour === null) bucket.nlb = null;
  return bucket;
}

export function ec2LinuxOnDemandMatch(row) {
  return (
    row['TermType'] === 'OnDemand' &&
    row['Product Family'] === 'Compute Instance' &&
    row['Tenancy'] === 'Shared' &&
    row['Operating System'] === 'Linux' &&
    (row['Pre Installed S/W'] ?? 'NA') === 'NA' &&
    row['CapacityStatus'] === 'Used' &&
    row['License Model'] === 'No License required' &&
    row['Unit'] === 'Hrs' &&
    row['operation'] === 'RunInstances'
  );
}