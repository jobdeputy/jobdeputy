import { describe, expect, it } from 'vitest';
import { MAX_SKILLS, readFacets } from '../src/facets.js';

const skills = (text: string) => (readFacets('it', text)?.skills as string[] | undefined) ?? [];

describe('readFacets (#381)', () => {
  it('reads the skills an IT description names, each once, in one order', () => {
    const text =
      'You will build services in TypeScript and Node.js on AWS, with PostgreSQL and Redis. ' +
      'Experience with Kubernetes (k8s), Terraform and CI/CD. Python is a plus; typescript again.';
    expect(skills(text)).toEqual([
      'Python',
      'TypeScript',
      'Node.js',
      'PostgreSQL',
      'Redis',
      'AWS',
      'Kubernetes',
      'Terraform',
      'CI/CD',
    ]);
  });

  it('tells apart names inside other names', () => {
    expect(skills('JavaScript and React.js')).toEqual(['JavaScript', 'React']);
    expect(skills('C++ and C#')).toEqual(['C++', 'C#']);
    expect(skills('ASP.NET Core')).toEqual(['.NET']);
    expect(skills('Our GitHub page')).toEqual([]);
  });

  it('reads an everyday word as a skill only where it stands for one', () => {
    expect(
      skills('We go fast. Rust never sleeps. Spring 2026 internship. Excel in a team.'),
    ).toEqual([]);
    expect(skills('Languages: Go, Rust, R and Swift.')).toEqual(['Go', 'Rust', 'R']);
    expect(skills('Golang services, Spring Boot, Apache Spark')).toEqual(['Go', 'Spring', 'Spark']);
  });

  it('keeps at most a set number of skills', () => {
    const everything =
      'Python Java JavaScript TypeScript Golang C++ C# .NET Kotlin Scala Ruby PHP Perl SQL Bash ' +
      'PowerShell React Angular Vue Node.js Next.js Django Flask FastAPI GraphQL gRPC Kafka ' +
      'RabbitMQ Hadoop Airflow dbt Snowflake Databricks PostgreSQL MySQL MongoDB DynamoDB ' +
      'Cassandra Redis Elasticsearch AWS Azure GCP Docker Kubernetes Terraform Ansible Jenkins';
    expect(skills(everything)).toHaveLength(MAX_SKILLS);
  });

  it('gives nothing for a field without facts, or a text without skills', () => {
    expect(readFacets('unclassified', 'Python and AWS')).toBeUndefined();
    expect(readFacets('toString', 'Python')).toBeUndefined();
    expect(readFacets('it', 'Friendly team, good coffee.')).toBeUndefined();
  });
});
