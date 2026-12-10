# oss-guard-data

Public runtime indices for [oss-guard](https://github.com/Ciel-Tan/oss-guard): compressed AWS on-demand price maps and (later) container base-image digests. The product repo fetches artifacts from:

`https://raw.githubusercontent.com/Ciel-Tan/oss-guard-data/main/aws-prices/`

## AWS price index

- **Source:** [AWS Price List Bulk API](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json) (`pricing.us-east-1.amazonaws.com`), streamed as regional CSV (never loaded whole into memory in the build script).
- **Schedule:** GitHub Actions `aws-prices.yml` — Mondays 03:00 UTC and `workflow_dispatch`.
- **Output:** `aws-prices/<region>.json.gz` (gzip JSON, schema version 1) and `aws-prices/index.json`.

### Schema (per region)

See plan in the private product repo: `ec2`, `ebs`, `rds`, `rdsStorage`, `elasticache`, `eksClusterHour`, `natGateway`, `alb`/`nlb`, `dynamodb`, `lambda`, `s3`, plus `generatedAt` and `publicationDate`.

### Row filters (commercial regions, on-demand USD)

| Service | Offer code | Key filters |
|---------|------------|-------------|
| EC2 instances | `AmazonEC2` | `TermType=OnDemand`, `Product Family=Compute Instance`, `Tenancy=Shared`, `Operating System=Linux`, `Pre Installed S/W=NA`, `CapacityStatus=Used`, `License Model=No License required`, `Unit=Hrs`, `operation=RunInstances` |
| EBS | `AmazonEC2` | `Product Family=Storage`, `TermType=OnDemand`, volume API `gp2`/`gp3`/`io1`/`io2`/`st1`/`sc1`/`standard` |
| NAT Gateway | `AmazonEC2` | `Product Family=NAT Gateway`, `TermType=OnDemand` |
| RDS instance | `AmazonRDS` | `Product Family=Database Instance`, `TermType=OnDemand`, engines normalized to `mysql`/`postgres`/`mariadb`/`aurora-*` |
| RDS storage | `AmazonRDS` | `Product Family=Database Storage`, `Unit=GB-Mo` |
| ElastiCache | `AmazonElastiCache` | `Product Family=Cache Instance`, `TermType=OnDemand`, `Unit=Hrs` |
| EKS control plane | `AmazonEKS` | `TermType=OnDemand`, cluster hour |
| ELB | `AWSELB` | Application / Network LB hourly and LCU rates |
| DynamoDB | `AmazonDynamoDB` | Provisioned RCU/WCU hourly |
| Lambda | `AWSLambda` | Requests and GB-second |
| S3 | `AmazonS3` | Standard storage and request rates |

Regions: all commercial codes from `AmazonEC2` `region_index.json`, excluding `us-gov-*` and `cn-*`.

### Build locally

```bash
npm ci
npm test
node --max-old-space-size=512 scripts/build-aws-prices.mjs --region us-east-1
```

### Dev measurement (us-east-1, 2026-12-10)

Single-region build on Apple Silicon (Node 22, 2026-12-10): **19.5s** wall time, peak RSS **~127 MB** (`time -l`), `us-east-1.json.gz` under 1 MB.

## License

MIT for scripts in this repository. AWS price list data remains subject to AWS terms on the bulk API disclaimer.