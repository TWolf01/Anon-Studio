export interface DemoSample {
  id: string;
  label: string;
  language: 'EN' | 'DE' | 'JSON' | 'XML' | 'YAML' | 'CSV';
  filename: string;
  description: string;
  content: string;
}

export const DEMO_SAMPLES: DemoSample[] = [
  {
    id: 'en-case-note',
    label: 'English Case Note',
    language: 'EN',
    filename: 'case-note-sample.txt',
    description: 'Includes repeated names, two date formats, gender/salutations, org, address, phone, email, and SSN.',
    content: `Case Summary — Confidential Intake Review
Date of Intake: March 14, 2024
Follow-up Scheduled: 2024-04-02

Client: Ms. Elena Rostova (female)
Address: 742 Evergreen Terrace, Springfield
Email: elena.rostova@northbridge-example.com
Phone: +1 202-555-0194
SSN: 123-45-6789

Summary:
On March 14, 2024, Ms. Elena Rostova met with Dr. Marcus Vance at Horizon Medical Center to discuss her employment transition from Northbridge Robotics Inc. Elena confirmed she signed the severance agreement on 02/19/2024 and forwarded the records to marcus.vance@horizon-example.org.

During the May review cycle, Vance noted that Elena requested all correspondence be sent directly to 742 Evergreen Terrace rather than her former office. A copy of this note will be archived under Case ID: HR-2024-8841.`,
  },
  {
    id: 'de-journalist-transcript',
    label: 'German Interview Notes',
    language: 'DE',
    filename: 'gespraechsprotokoll-beispiel.txt',
    description: 'Bilingual/German transcript with umlauts, German dates, valid test IBAN, salutations, gender, address, and organization.',
    content: `Gesprächsprotokoll — Hintergrundgespräch (Vertraulich)
Datum: 14.03.2024
Nächster Termin: 28. März 2024

Gesprächspartnerin: Frau Dr. Katharina Müller (weiblich)
Organisation: Nordstern Medien GmbH
Anschrift: Friedrichstraße 124, 10117 Berlin
E-Mail: k.mueller@nordstern-beispiel.de
Telefon: +49 30 23125678
Honorarkonto (IBAN): DE89 3704 0044 0532 0130 00

Notizen:
Im Gespräch am 14.03.2024 berichtete Frau Katharina Müller über interne Abläufe bei der Nordstern Medien GmbH. Auch Herr Tobias König vom Klinikum Charité bestätigte die Angaben telefonisch unter 0171-4829103.

Müller erklärte, sie habe die Unterlagen bereits am 05.02.2024 an das Institut für Medienforschung übergeben. Für Rückfragen bat König darum, sich ausschließlich per E-Mail (tobias.koenig@beispiel-klinik.de) zu melden. Steuer-ID: 86095742719.`,
  },
  {
    id: 'json-user-profile',
    label: 'JSON API Payload',
    language: 'JSON',
    filename: 'user-profile-sample.json',
    description: 'Nested JSON with structured PII fields & free-text notes — anonymizes only values while keeping schema keys valid.',
    content: `{
  "schemaVersion": 2,
  "recordType": "patient_intake",
  "patient": {
    "fullName": "Elena Rostova",
    "gender": "female",
    "birthDate": "1991-08-22",
    "email": "elena.rostova@northbridge-example.com",
    "phone": "+49 30 23125678",
    "iban": "DE89 3704 0044 0532 0130 00",
    "company": "AetherWorks",
    "address": {
      "street": "Friedrichstraße 124",
      "city": "10117 Berlin"
    }
  },
  "contacts": [
    {
      "name": "Tobias König",
      "role": "referring_physician",
      "organization": "Klinikum Charité",
      "email": "tobias.koenig@beispiel-klinik.de"
    }
  ],
  "notes": "On 14.03.2024, Ms. Elena Rostova spoke with Herr Tobias König and said \\"please send records to 742 Evergreen Terrace, Springfield\\"."
}`,
  },
  {
    id: 'xml-patient-record',
    label: 'XML Patient Record',
    language: 'XML',
    filename: 'patient-record-sample.xml',
    description: 'XML with attributes, nested elements, and inline notes — preserves all XML tags & attribute names.',
    content: `<?xml version="1.0" encoding="UTF-8"?>
<intakeRecord version="1.0" status="verified">
  <!-- Schema tags and attribute names stay intact -->
  <patient gender="female" email="elena.rostova@northbridge-example.com">
    <fullName>Elena Rostova</fullName>
    <birthDate>1991-08-22</birthDate>
    <phone>+49 30 23125678</phone>
    <iban>DE89 3704 0044 0532 0130 00</iban>
    <company>AetherWorks</company>
    <address>
      <street>Friedrichstraße 124</street>
      <city>10117 Berlin</city>
    </address>
  </patient>
  <notes>On 14.03.2024, Ms. Elena Rostova consulted Herr Tobias König at Klinikum Charité &amp; requested copies sent to Springfield.</notes>
</intakeRecord>`,
  },
  {
    id: 'yaml-hr-profile',
    label: 'YAML Config / HR Profile',
    language: 'YAML',
    filename: 'employee-profile-sample.yaml',
    description: 'YAML with nested mappings, lists, comments, and multiline block notes — preserves keys & valid YAML syntax.',
    content: `---
# HR Case Export (keys & comments protected)
schema_version: 1
record_type: employee_case
employee:
  full_name: Katharina Müller
  gender: weiblich
  birth_date: 1988-11-03
  email: k.mueller@nordstern-beispiel.de
  phone: "+49 30 23125678"
  iban: DE89 3704 0044 0532 0130 00
  company: Nordstern Medien GmbH
  address:
    street: Friedrichstraße 124
    city: 10117 Berlin
reviewers:
  - name: Tobias König
    role: legal_counsel
    organization: Klinikum Charité
notes: |
  Am 14.03.2024 besprach Frau Katharina Müller den Fall mit Herr Tobias König.
  Folgetermin geplant am 28. März 2024 in Springfield.`,
  },
  {
    id: 'csv-contact-table',
    label: 'CSV Contact Table',
    language: 'CSV',
    filename: 'contacts-sample.csv',
    description: 'RFC 4180 CSV with quoted cells & prose notes — keeps header row and exact column counts intact.',
    content: `record_id,full_name,gender,birth_date,email,phone,company,city,notes
1001,Elena Rostova,female,1991-08-22,elena.rostova@northbridge-example.com,+1 202-555-0194,Northbridge Robotics Inc.,Springfield,"Met Dr. Marcus Vance on March 14, 2024 at 742 Evergreen Terrace"
1002,Katharina Müller,weiblich,14.03.1988,k.mueller@nordstern-beispiel.de,+49 30 23125678,Nordstern Medien GmbH,10117 Berlin,"IBAN DE89 3704 0044 0532 0130 00 bestätigt am 28. März 2024"
1003,Tobias König,männlich,1985-06-11,tobias.koenig@beispiel-klinik.de,0171-4829103,Klinikum Charité,Berlin,"Folgegespräch mit Frau Katharina Müller"`,
  },
];
