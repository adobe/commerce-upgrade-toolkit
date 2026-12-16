---
name: service-contracts
user-invocable: false
description: "Stable `Api/` interfaces annotated `@api`: scalar/Data-interface signatures, not Models. Preserve deployed contracts; add methods rather than breaking consumers. Exact diffs and target-version validation retain approval gates."
---

# Skill: service-contracts

Stable `Api/` interfaces annotated `@api`: scalar/Data-interface signatures, not Models.
Preserve deployed contracts; add methods rather than breaking consumers. Exact diffs and
target-version validation retain approval gates.

## Repository / Data / SearchResults
```php
namespace Vendor\Module\Api;

/** @api */
interface EntityRepositoryInterface
{
    public function getById(int $id): Data\EntityInterface;
    public function save(Data\EntityInterface $entity): Data\EntityInterface;
    public function delete(Data\EntityInterface $entity): bool;
    public function deleteById(int $id): bool;
    public function getList(
        \Magento\Framework\Api\SearchCriteriaInterface $criteria
    ): Data\EntitySearchResultsInterface;
}
```
`Api/Data/EntityInterface`: ENTITY_ID/NAME constants, typed `getId(): ?int`,
`getName(): string`, `setName(string $name): self`.
`EntitySearchResultsInterface` extends native SearchResultsInterface, annotates typed
EntityInterface[] getItems/setItems, preserving target-compatible signatures.

## DI and implementation

Wire repository interface → EntityRepository, Data interface → Entity, and custom results
interface → compatible implementation/generated factory. Do not assume generic native
SearchResults implements your custom interface.
```php
public function getList(SearchCriteriaInterface $criteria): EntitySearchResultsInterface
{
    $collection = $this->collectionFactory->create();
    $this->collectionProcessor->process($criteria, $collection);
    $results = $this->searchResultsFactory->create();
    $results->setSearchCriteria($criteria);
    $results->setItems($collection->getItems());
    $results->setTotalCount($collection->getSize());
    return $results;
}
```
Verify filters/paging/counts and target DI; repository is not itself a SearchCriteria subtype.
