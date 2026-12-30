class Refused(Exception):
    """A request that cannot be done, with a message a person can read."""

    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status
