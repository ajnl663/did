from enum import Enum


class UserRole(str, Enum):
    GOVERNANCE_ADMIN = "governance_admin"
    TIER1_AUTHORITY = "tier1_authority"
    TIER2_ISSUER = "tier2_issuer"
    TIER3_ISSUER = "tier3_issuer"
    VERIFIER = "verifier"
    WORKER = "worker"


class OrganisationStatus(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"
    SUSPENDED = "suspended"
    REVOKED = "revoked"


class OrganisationType(str, Enum):
    ROOT_AUTHORITY = "root_authority"
    WELFARE_BOARD = "welfare_board"
    GOVERNMENT_AUTHORITY = "government_authority"
    NGO = "ngo"
    TRAINING_CENTRE = "training_centre"
    EMPLOYER = "employer"
    CONTRACTOR = "contractor"
    VERIFIER_ORG = "verifier_org"


class CredentialType(str, Enum):
    IDENTITY = "identity"
    WORK_HISTORY = "work_history"
    SKILL = "skill"
    WELFARE_ELIGIBILITY = "welfare_eligibility"


class AccreditationStatus(str, Enum):
    ACTIVE = "active"
    REVOKED = "revoked"
    EXPIRED = "expired"
